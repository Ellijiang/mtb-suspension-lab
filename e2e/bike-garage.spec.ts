import { expect, test } from '@playwright/test'
import { syntheticSinglePivotProfile } from '../src/domain/fixtures/syntheticBikeProfiles'

test('creates a private local bike profile with user-supplied geometry', async ({ page }) => {
  await page.goto('/')
  await page.getByRole('button', { name: 'Bike Garage' }).click()

  await expect(page.getByRole('heading', { name: /Your Bike Garage/ })).toBeVisible()
  await expect(page.getByText('LOCAL ONLY')).toBeVisible()
  await page.getByRole('button', { name: /Add a bike/ }).click()

  await page.getByLabel('Profile name *').fill('Elliot DH test bike')
  await page.getByLabel('Record type').selectOption('real-bike')
  await page.getByLabel('Manufacturer').fill('Example Bikes')
  await page.getByLabel('Model', { exact: true }).fill('DH Prototype')
  await page.getByLabel('Model year').fill('2026')
  await page.getByLabel('First frame size *').fill('L')
  await page.getByLabel('Head angle · °').fill('63.5')
  await page.getByLabel('Reach · mm').fill('475')
  await page.getByRole('button', { name: 'Create bike profile' }).click()

  await expect(page.getByRole('button', { name: /Elliot DH test bike/ })).toBeVisible()
  await expect(page.getByText('63.5 °')).toBeVisible()
  await expect(page.getByText('475 mm')).toBeVisible()
  await expect(page.getByText('Local revision 1')).toBeVisible()
  await expect(page.getByText(/LOCAL ONLY/)).toBeVisible()
})

test('adds a second frame size, updates profile identity and exports JSON', async ({ page }) => {
  await page.goto('/')
  await page.getByRole('button', { name: 'Bike Garage' }).click()
  await page.getByRole('button', { name: /Add a bike/ }).click()
  await page.getByLabel('Profile name *').fill('Garage test bike')
  await page.getByLabel('First frame size *').fill('M')
  await page.getByRole('button', { name: 'Create bike profile' }).click()

  await page.getByLabel('Size label *').fill('L')
  await page.getByLabel('Head angle · °').fill('64')
  await page.getByLabel('Reach · mm').fill('490')
  await page.getByRole('button', { name: 'Add frame size' }).click()
  await expect(page.getByText('Size L', { exact: true })).toBeVisible()
  await expect(page.getByText('490 mm')).toBeVisible()

  await page.getByLabel('Bike name').fill('Garage test bike v2')
  await page.getByRole('button', { name: 'Save details' }).click()
  await expect(page.getByRole('button', { name: /Garage test bike v2/ })).toBeVisible()

  const downloadPromise = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Export JSON' }).click()
  const download = await downloadPromise
  expect(download.suggestedFilename()).toContain('Garage test bike v2')
  expect(download.suggestedFilename()).toContain('.json')
})

test('imports a validated Bike Profile JSON and returns to Kinematics Lab', async ({ page }) => {
  await page.goto('/')
  await page.getByRole('button', { name: 'Bike Garage' }).click()
  await page.getByPlaceholder('Paste a Bike Profile JSON document…')
    .fill(JSON.stringify(syntheticSinglePivotProfile))

  await page.getByRole('button', { name: 'Validate & import' }).click()
  await expect(page.getByRole('button', { name: /Synthetic Single Pivot Test Bike/ })).toBeVisible()
  await expect(page.getByText('JSON IMPORTED')).toBeVisible()

  await page.getByRole('button', { name: 'Kinematics Lab', exact: true }).click()
  await expect(page.getByRole('heading', { name: /Understand how/ })).toBeVisible()
})


test('creates a measured Single Pivot setup and saves an immutable analysis run', async ({ page }) => {
  const pageErrors: string[] = []
  page.on('pageerror', (error) => pageErrors.push(error.message))
  await page.goto('/')
  await page.getByRole('button', { name: 'Bike Garage' }).click()
  await page.getByRole('button', { name: /Add a bike/ }).click()
  await page.getByLabel('Profile name *').fill('Single Pivot analysis test')
  await page.getByRole('button', { name: 'Create bike profile' }).click()

  await page.getByLabel('Rear shock stroke · mm').fill('65')
  await page.getByLabel('Main pivot X · mm').fill('0')
  await page.getByLabel('Main pivot Y · mm').fill('0')
  await page.getByLabel('Rear axle X · mm').fill('420')
  await page.getByLabel('Rear axle Y · mm').fill('20')
  await page.getByLabel('Moving shock eye X · mm').fill('220')
  await page.getByLabel('Moving shock eye Y · mm').fill('70')
  await page.getByLabel('Fixed shock eye X · mm').fill('100')
  await page.getByLabel('Fixed shock eye Y · mm').fill('260')
  await page.getByRole('button', { name: 'Save suspension model' }).click()

  await expect(page.getByText(/Suspension model saved/)).toBeVisible()
  await expect(page.getByText(/M · Rear suspension/)).toBeVisible()

  await page.getByRole('button', { name: 'Run & save analysis' }).click()
  try {
    await expect.poll(async () => {
      const successTexts = await page.locator('.garage-inline-success').allTextContents()
      const errorTexts = await page.locator('.garage-error').allTextContents()
      const success = successTexts.join(' ')
      if (success.includes('Analysis snapshot saved')) return 'success'
      return errorTexts.length > 0 ? 'error: ' + errorTexts.join(' ') : success || 'pending'
    }).toBe('success')
  } catch (reason) {
    console.log('Bike Garage analysis messages:', await page.locator('.garage-inline-success').allTextContents())
    console.log('Bike Garage analysis errors:', await page.locator('.garage-error').allTextContents())
    console.log('Bike Garage analysis section:', (await page.locator('.suspension-setup').innerText()).slice(-2200))
    console.log('Bike Garage page errors:', pageErrors)
    throw reason
  }
  await expect(page.getByText('Saved analysis snapshots').locator('..').getByText('1')).toBeVisible()
  const downloadPromise = page.waitForEvent('download')
  await page.locator('.saved-analysis-row').getByRole('button', { name: 'Export JSON' }).click()
  const download = await downloadPromise
  expect(download.suggestedFilename()).toContain('.analysis.json')
})


test('keeps the Bike Garage usable without horizontal overflow at a mobile width', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/')
  await page.getByRole('button', { name: 'Bike Garage' }).click()

  await expect(page.getByRole('heading', { name: /Your Bike Garage/ })).toBeVisible()
  const hasHorizontalOverflow = await page.evaluate(() =>
    document.documentElement.scrollWidth > document.documentElement.clientWidth,
  )
  expect(hasHorizontalOverflow).toBe(false)

  await page.getByRole('button', { name: /Add a bike/ }).click()
  await expect(page.getByLabel('Profile name *')).toBeVisible()
  await page.getByLabel('Profile name *').fill('Mobile layout test bike')
  await page.getByRole('button', { name: 'Create bike profile' }).click()
  await expect(page.getByRole('button', { name: /Mobile layout test bike/ })).toBeVisible()
})
