import { randomUUID } from 'node:crypto'
import { expect, test, type Browser, type Page, type Route } from '@playwright/test'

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

test('serializes Sync now across two tabs sharing the same account', async ({ page }) => {
  test.setTimeout(90_000)
  const account = createTestAccount()
  const bikeName = 'Multi-tab bike ' + randomUUID()

  await openBikeGarage(page)
  await signUp(page, account)
  await choosePrivateAccountStorage(page)
  await createBikeProfile(page, bikeName)

  const secondTab = await page.context().newPage()
  await openBikeGarage(secondTab)
  await openAccountPanel(secondTab)
  await expect(secondTab.locator('.account-connected')).toContainText(account.email)
  await choosePrivateAccountStorage(secondTab)
  await expect(secondTab.getByRole('button', { name: new RegExp(bikeName) })).toBeVisible()

  let postCount = 0
  let releaseFirstPost!: () => void
  const firstPostGate = new Promise<void>((resolve) => { releaseFirstPost = resolve })
  let notifyPostStarted!: () => void
  const postStarted = new Promise<void>((resolve) => { notifyPostStarted = resolve })
  const stallFirstProfilePost = async (route: Route) => {
    if (route.request().method() === 'POST') {
      postCount += 1
      if (postCount === 1) {
        notifyPostStarted()
        await firstPostGate
      }
    }
    await route.continue()
  }
  await page.route('**/rest/v1/bike_profiles*', stallFirstProfilePost)
  await secondTab.route('**/rest/v1/bike_profiles*', stallFirstProfilePost)

  await openAccountPanel(page)
  const firstClick = page.getByRole('button', { name: 'Sync now', exact: true }).click()
  await postStarted

  await openAccountPanel(secondTab)
  await secondTab.getByRole('button', { name: 'Sync now', exact: true }).click()
  await expect(secondTab.locator('.account-error')).toContainText('already running')

  releaseFirstPost()
  await firstClick
  await expect(page.locator('.account-sync-message'))
    .toContainText('1 of 1 queued changes acknowledged')
  expect(postCount).toBe(1)

  await expect(page.locator('.account-connected')).toContainText(account.email)
  await expect(secondTab.locator('.account-connected')).toContainText(account.email)
  await secondTab.close()
})

test('broadcasts account switches across tabs without exposing the previous private workspace', async ({ page }) => {
  test.setTimeout(90_000)
  const accountA = createTestAccount()
  const accountB = createTestAccount()
  const bikeName = 'Private partition bike ' + randomUUID()

  await openBikeGarage(page)
  await signUp(page, accountA)
  await choosePrivateAccountStorage(page)
  await createBikeProfile(page, bikeName)

  const secondTab = await page.context().newPage()
  await openBikeGarage(secondTab)
  await openAccountPanel(secondTab)
  await expect(secondTab.locator('.account-connected')).toContainText(accountA.email)
  await choosePrivateAccountStorage(secondTab)
  await expect(secondTab.getByRole('button', { name: new RegExp(bikeName) })).toBeVisible()

  await secondTab.getByRole('button', { name: 'Sign out on this device', exact: true }).click()
  await openAccountPanel(page)
  await expect(page.locator('.account-mode-switch')).toBeVisible()

  await signUp(secondTab, accountB)
  await openAccountPanel(page)
  await expect(page.locator('.account-connected')).toContainText(accountB.email)
  await choosePrivateAccountStorage(page)
  await choosePrivateAccountStorage(secondTab)
  await expect(page.getByRole('button', { name: new RegExp(bikeName) })).toHaveCount(0)
  await expect(secondTab.getByRole('button', { name: new RegExp(bikeName) })).toHaveCount(0)

  await openAccountPanel(secondTab)
  await secondTab.getByRole('button', { name: 'Sign out on this device', exact: true }).click()
  await signIn(secondTab, accountA)
  await openAccountPanel(page)
  await expect(page.locator('.account-connected')).toContainText(accountA.email)
  await choosePrivateAccountStorage(page)
  await choosePrivateAccountStorage(secondTab)
  await expect(page.getByRole('button', { name: new RegExp(bikeName) })).toBeVisible()
  await secondTab.close()
})

test('recovers a committed profile create when its response is lost and the tab is reopened', async ({ page }) => {
  test.setTimeout(90_000)
  const account = createTestAccount()
  const bikeName = 'Ambiguous commit bike ' + randomUUID()

  await openBikeGarage(page)
  await signUp(page, account)
  await choosePrivateAccountStorage(page)
  await createBikeProfile(page, bikeName)

  let committedStatus = 0
  await page.route('**/rest/v1/bike_profiles*', async (route) => {
    if (route.request().method() === 'POST') {
      const response = await route.fetch()
      committedStatus = response.status()
      await route.abort('connectionfailed')
      return
    }
    await route.continue()
  })

  await syncNow(page)
  expect(committedStatus).toBe(201)
  await expect(page.locator('.account-sync-message')).toContainText('temporary failures')

  const context = page.context()
  await page.close()
  const resumedPage = await context.newPage()
  await openBikeGarage(resumedPage)
  await openAccountPanel(resumedPage)
  await expect(resumedPage.locator('.account-connected')).toContainText(account.email)
  await choosePrivateAccountStorage(resumedPage)
  await expect(resumedPage.getByRole('button', { name: new RegExp(bikeName) })).toBeVisible()

  // The first lost-response attempt is retained with the normal 2s exponential-backoff.
  // An explicit retry after that deadline proves the same durable operation is recovered.
  await resumedPage.waitForTimeout(2_500)
  const remoteListResponse = resumedPage.waitForResponse((response) =>
    response.url().includes('/rest/v1/bike_profiles') &&
    response.request().method() === 'GET' &&
    response.status() === 200,
  )
  await syncNow(resumedPage)
  const remoteRows = await (await remoteListResponse).json() as unknown[]
  expect(remoteRows).toHaveLength(1)
  await expect(resumedPage.locator('.account-sync-message'))
    .toContainText('1 of 1 queued changes acknowledged')
  await expect(resumedPage.locator('.account-conflicts')).toHaveCount(0)
  await resumedPage.close()
})

})
