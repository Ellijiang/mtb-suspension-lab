import { randomUUID } from 'node:crypto'
import { expect, test, type Browser, type Page } from '@playwright/test'

interface TestAccount {
  readonly email: string
  readonly password: string
}

function createTestAccount(): TestAccount {
  return {
    email: 'mtb-garage-e2e-' + randomUUID() + '@example.com',
    password: 'Browser-Recovery-2026!',
  }
}

async function openBikeGarage(page: Page): Promise<void> {
  await page.goto('/')
  await page.getByRole('button', { name: 'Bike Garage' }).click()
  await expect(page.getByRole('heading', { name: /Your Bike Garage/ })).toBeVisible()
}

async function openAccountPanel(page: Page): Promise<void> {
  const panel = page.locator('.account-access')
  await expect(panel).toBeVisible()
  const isOpen = await panel.evaluate((node) => (node as HTMLDetailsElement).open)
  if (!isOpen) await panel.locator('summary').click()
}

async function signUp(page: Page, account: TestAccount): Promise<void> {
  await openAccountPanel(page)
  await page.locator('.account-mode-switch').getByRole('button', { name: 'Create account', exact: true }).click()
  await page.getByLabel('Email').fill(account.email)
  await page.getByLabel('Password').fill(account.password)
  await page.getByRole('button', { name: 'Create private account', exact: true }).click()
  await expect(page.locator('.account-connected')).toContainText(account.email)
}

async function signIn(page: Page, account: TestAccount): Promise<void> {
  await openAccountPanel(page)
  await page.locator('.account-mode-switch').getByRole('button', { name: 'Sign in', exact: true }).click()
  await page.getByLabel('Email').fill(account.email)
  await page.getByLabel('Password').fill(account.password)
  await page.locator('.account-auth-form').getByRole('button', { name: 'Sign in', exact: true }).click()
  await expect(page.locator('.account-connected')).toContainText(account.email)
}

async function choosePrivateAccountStorage(page: Page): Promise<void> {
  const button = page.getByRole('button', { name: 'Private account', exact: true })
  await expect(button).toBeEnabled()
  await button.click()
  await expect(button).toHaveClass(/selected/)
}

async function createBikeProfile(page: Page, name: string): Promise<void> {
  await page.getByRole('button', { name: /Add a bike/ }).click()
  await page.getByLabel('Profile name *').fill(name)
  await page.getByLabel('First frame size *').fill('L')
  await page.getByRole('button', { name: 'Create bike profile', exact: true }).click()
  await expect(page.getByRole('button', { name: new RegExp(name) })).toBeVisible()
}

async function syncNow(page: Page): Promise<void> {
  await openAccountPanel(page)
  await page.getByRole('button', { name: 'Sync now', exact: true }).click()
  await expect(page.locator('.account-sync-message')).not.toBeEmpty()
}

async function newContextPage(browser: Browser): Promise<{ context: Awaited<ReturnType<Browser['newContext']>>; page: Page }> {
  const context = await browser.newContext()
  const page = await context.newPage()
  await openBikeGarage(page)
  return { context, page }
}

test.describe('Authenticated browser recovery', () => {
test('retains pending account data through a PostgREST outage and restores the session after reload and re-login', async ({ page }) => {
  test.setTimeout(60_000)
  const account = createTestAccount()
  const bikeName = 'Recovery bike ' + randomUUID()

  await openBikeGarage(page)
  await signUp(page, account)
  await choosePrivateAccountStorage(page)
  await createBikeProfile(page, bikeName)

  await page.route('**/rest/v1/**', (route) => route.abort())
  await syncNow(page)
  await expect(page.locator('.account-sync-message')).toContainText('Pull not complete')
  await expect(page.locator('.account-sync-message')).toContainText('pending items remain')
  await expect(page.getByRole('button', { name: new RegExp(bikeName) })).toBeVisible()

  // Reload while PostgREST is still unavailable: session and pending outbox
  // entries must survive the real browser navigation.
  await page.reload()
  await page.getByRole('button', { name: 'Bike Garage' }).click()
  await expect(page.getByRole('heading', { name: /Your Bike Garage/ })).toBeVisible()
  await openAccountPanel(page)
  await expect(page.locator('.account-connected')).toContainText(account.email)
  await choosePrivateAccountStorage(page)
  await expect(page.getByRole('button', { name: new RegExp(bikeName) })).toBeVisible()
  await syncNow(page)
  await expect(page.locator('.account-sync-message')).toContainText('Pull not complete')
  await expect(page.locator('.account-sync-message')).toContainText('pending items remain')

  await page.unroute('**/rest/v1/**')
  await syncNow(page)
  await expect(page.locator('.account-sync-message')).toContainText('1 of 1 queued changes acknowledged')
  await expect(page.locator('.account-sync-message')).not.toContainText('pending items remain')

  await page.getByRole('button', { name: 'Sign out on this device', exact: true }).click()
  await openAccountPanel(page)
  await expect(page.locator('.account-mode-switch')).toBeVisible()
  await signIn(page, account)
  await choosePrivateAccountStorage(page)
  await expect(page.getByRole('button', { name: new RegExp(bikeName) })).toBeVisible()
  await syncNow(page)
  await expect(page.locator('.account-sync-message')).toContainText('Pull complete')
})

test('serializes Sync now across two tabs for the same private account', async ({ page }) => {
  test.setTimeout(90_000)
  const account = createTestAccount()
  const bikeName = 'Cross-tab sync bike ' + randomUUID()
  await openBikeGarage(page)
  await signUp(page, account)
  await choosePrivateAccountStorage(page)
  await createBikeProfile(page, bikeName)

  const secondPage = await page.context().newPage()
  let releaseWrite: () => void = () => {}
  let signalWriteStarted: () => void = () => {}
  let writeCount = 0
  const writeStarted = new Promise<void>((resolve) => {
    signalWriteStarted = resolve
  })
  const writeGate = new Promise<void>((resolve) => {
    releaseWrite = resolve
  })

  try {
    await openBikeGarage(secondPage)
    await openAccountPanel(secondPage)
    await expect(secondPage.locator('.account-connected')).toContainText(account.email)
    await choosePrivateAccountStorage(secondPage)

    await page.route('**/rest/v1/**', async (route) => {
      if (route.request().method() === 'POST') {
        writeCount += 1
        signalWriteStarted()
        await writeGate
      }
      await route.continue()
    })

    await openAccountPanel(page)
    await page.getByRole('button', { name: 'Sync now', exact: true }).click()
    await writeStarted

    await openAccountPanel(secondPage)
    await secondPage.getByRole('button', { name: 'Sync now', exact: true }).click()
    await expect(secondPage.locator('.account-error')).toContainText(
      'already syncing in another tab or task',
    )

    releaseWrite()
    await expect(page.locator('.account-sync-message')).toContainText(
      '1 of 1 queued changes acknowledged',
    )
    expect(writeCount).toBe(1)

    await syncNow(secondPage)
    await expect(secondPage.locator('.account-sync-message')).toContainText('Pull complete')
  } finally {
    releaseWrite()
    await page.unroute('**/rest/v1/**')
    await secondPage.close()
  }
})

test('propagates an account switch between tabs without exposing the previous private garage', async ({ page }) => {
  test.setTimeout(90_000)
  const firstAccount = createTestAccount()
  const secondAccount = createTestAccount()
  const privateBikeName = 'Account A private bike ' + randomUUID()

  await openBikeGarage(page)
  await signUp(page, firstAccount)
  await choosePrivateAccountStorage(page)
  await createBikeProfile(page, privateBikeName)
  await syncNow(page)
  await expect(page.locator('.account-sync-message')).toContainText(
    '1 of 1 queued changes acknowledged',
  )

  const secondPage = await page.context().newPage()
  try {
    await openBikeGarage(secondPage)
    await openAccountPanel(secondPage)
    await expect(secondPage.locator('.account-connected')).toContainText(firstAccount.email)

    await secondPage.getByRole('button', { name: 'Sign out on this device', exact: true }).click()
    await expect(secondPage.locator('.account-mode-switch')).toBeVisible()
    await openAccountPanel(page)
    await expect(page.locator('.account-mode-switch')).toBeVisible()

    await signUp(secondPage, secondAccount)
    await openAccountPanel(page)
    await expect(page.locator('.account-connected')).toContainText(secondAccount.email)
    await choosePrivateAccountStorage(page)
    await expect(page.getByRole('button', { name: new RegExp(privateBikeName) })).toHaveCount(0)
    await expect(page.getByText('No bike profiles yet. Create one above or import a JSON profile.')).toBeVisible()
  } finally {
    await secondPage.close()
  }
})

test('recovers a synced bike in a fresh browser and keeps it isolated from another account', async ({ page, browser }) => {
  test.setTimeout(90_000)
  const owner = createTestAccount()
  const other = createTestAccount()
  const bikeName = 'Cross-browser bike ' + randomUUID()

  await openBikeGarage(page)
  await signUp(page, owner)
  await choosePrivateAccountStorage(page)
  await createBikeProfile(page, bikeName)
  await syncNow(page)
  await expect(page.locator('.account-sync-message')).toContainText('1 of 1 queued changes acknowledged')

  const ownerBrowser = await newContextPage(browser)
  try {
    await signIn(ownerBrowser.page, owner)
    await choosePrivateAccountStorage(ownerBrowser.page)
    await syncNow(ownerBrowser.page)
    await expect(ownerBrowser.page.getByRole('button', { name: new RegExp(bikeName) })).toBeVisible()
    await expect(ownerBrowser.page.locator('.account-sync-message')).toContainText('bikes imported')
  } finally {
    await ownerBrowser.context.close()
  }

  const otherBrowser = await newContextPage(browser)
  try {
    await signUp(otherBrowser.page, other)
    await choosePrivateAccountStorage(otherBrowser.page)
    await syncNow(otherBrowser.page)
    await expect(otherBrowser.page.locator('.account-sync-message')).toContainText('Pull complete')
    await expect(otherBrowser.page.getByRole('button', { name: new RegExp(bikeName) })).toHaveCount(0)
    await expect(otherBrowser.page.getByText('No bike profiles yet. Create one above or import a JSON profile.')).toBeVisible()
  } finally {
    await otherBrowser.context.close()
  }
})
})
