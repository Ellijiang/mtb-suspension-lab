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
