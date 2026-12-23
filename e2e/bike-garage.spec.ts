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
  await page.getByLabel('Seat tube angle · °').fill('78')
  await page.getByLabel('Reach · mm').fill('475')
  await page.getByLabel('Stack · mm').fill('630')
  await page.getByLabel('Wheelbase · mm').fill('1240')
  await page.getByLabel('Chainstay · mm').fill('445')
  await page.getByLabel('BB drop · mm').fill('20')
  await page.getByLabel('BB height · mm').fill('350')
  await page.getByLabel('Seat tube length · mm').fill('420')
  await page.getByLabel('Effective top tube · mm').fill('600')
  await page.getByLabel('Front centre · mm').fill('795')
  await page.getByRole('button', { name: 'Create bike profile' }).click()

  await expect(page.getByRole('button', { name: /Elliot DH test bike/ })).toBeVisible()
  await expect(page.getByText('63.5 °')).toBeVisible()
  await expect(page.getByText('78.0 °')).toBeVisible()
  await expect(page.getByText('475 mm')).toBeVisible()
  await expect(page.getByText('350 mm')).toBeVisible()
  await expect(page.getByText('795 mm')).toBeVisible()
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
  await page.getByLabel('Seat tube angle · °').fill('77')
  await page.getByLabel('Reach · mm').fill('490')
  await page.getByLabel('Stack · mm').fill('520')
  await page.getByLabel('Wheelbase · mm').fill('1240')
  await page.getByLabel('Chainstay · mm').fill('445')
  await page.getByLabel('BB drop · mm').fill('15')
  await page.getByLabel('BB height · mm').fill('350')
  await page.getByLabel('Seat tube length · mm').fill('440')
  await page.getByLabel('Effective top tube · mm').fill('600')
  await page.getByLabel('Front centre · mm').fill('800')
  await page.getByRole('button', { name: 'Add frame size' }).click()
  await expect(page.getByText('Size L', { exact: true })).toBeVisible()
  await expect(page.getByText('490 mm')).toBeVisible()
  await expect(page.getByText('77.0 °')).toBeVisible()
  await expect(page.getByText('350 mm')).toBeVisible()
  await expect(page.getByText('800 mm')).toBeVisible()

  await page.getByLabel('Bike name').fill('Garage test bike v2')
  await page.getByLabel('Record type').selectOption('real-bike')
  await page.getByLabel('Category').selectOption('downhill')
  await page.getByRole('button', { name: 'Save details' }).click()
  await expect(page.getByRole('button', { name: /Garage test bike v2/ })).toBeVisible()
  await expect(page.getByLabel('Record type')).toHaveValue('real-bike')
  await expect(page.getByLabel('Category')).toHaveValue('downhill')

  await page.getByLabel('Record type').selectOption('custom-build')
  await page.getByLabel('Category').selectOption('')
  await page.getByRole('button', { name: 'Save details' }).click()
  await expect(page.getByLabel('Record type')).toHaveValue('custom-build')
  await expect(page.getByLabel('Category')).toHaveValue('')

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
  await page.goto('/')
  await page.getByRole('button', { name: 'Bike Garage' }).click()
  await page.getByRole('button', { name: /Add a bike/ }).click()
  await page.getByLabel('Profile name *').fill('山地速降测试车')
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
  await expect.poll(async () => {
    const success = (await page.locator('.garage-inline-success').allTextContents()).join(' ')
    if (success.includes('Analysis snapshot saved')) return success
    const error = (await page.locator('.garage-error').allTextContents()).join(' ')
    return error || success || 'pending'
  }).toContain('Analysis snapshot saved')

  await expect(page.getByText('Saved analysis snapshots').locator('..').getByText('1')).toBeVisible()

  const resultDetails = page.locator('.saved-analysis-details').first()
  await resultDetails.locator('summary').click()
  await expect(resultDetails.getByText('Shock compression', { exact: true })).toBeVisible()
  await expect(resultDetails.getByText('Vertical leverage ratio', { exact: true })).toBeVisible()
  await expect(resultDetails.getByText('Model assumptions', { exact: true })).toBeVisible()
  await expect(resultDetails.getByText('Solver diagnostics', { exact: true })).toBeVisible()
  await expect(resultDetails.getByText('Read-only snapshot', { exact: false })).toBeVisible()

  const downloadPromise = page.waitForEvent('download')
  await page.locator('.saved-analysis-row').getByRole('button', { name: 'Export JSON' }).click()
  const download = await downloadPromise
  expect(download.suggestedFilename()).toContain('山地速降测试车')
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


test('resets unsaved suspension geometry when switching to another bike profile', async ({ page }) => {
  await page.goto('/')
  await page.getByRole('button', { name: 'Bike Garage' }).click()

  await page.getByRole('button', { name: /Add a bike/ }).click()
  await page.getByLabel('Profile name *').fill('Suspension draft source bike')
  await page.getByLabel('First frame size *').fill('M')
  await page.getByRole('button', { name: 'Create bike profile' }).click()

  const shockStroke = page.getByLabel('Rear shock stroke · mm')
  const mainPivotX = page.getByLabel('Main pivot X · mm')
  await shockStroke.fill('65')
  await mainPivotX.fill('123')

  await page.getByRole('button', { name: /Add a bike/ }).click()
  await page.getByLabel('Profile name *').fill('Suspension draft destination bike')
  await page.getByLabel('First frame size *').fill('L')
  await page.getByRole('button', { name: 'Create bike profile' }).click()

  await expect(page.getByRole('button', { name: /Suspension draft destination bike/ })).toBeVisible()
  await expect(page.getByLabel('Rear shock stroke · mm')).toHaveValue('')
  await expect(page.getByLabel('Main pivot X · mm')).toHaveValue('')
})


test('edits existing frame geometry and clears a measurement without disturbing other sizes', async ({ page }) => {
  await page.goto('/')
  await page.getByRole('button', { name: 'Bike Garage' }).click()
  await page.getByRole('button', { name: /Add a bike/ }).click()
  await page.getByLabel('Profile name *').fill('Geometry edit test bike')
  await page.getByLabel('First frame size *').fill('M')
  await page.getByLabel('Head angle · °').fill('63.5')
  await page.getByLabel('Reach · mm').fill('475')
  await page.getByRole('button', { name: 'Create bike profile' }).click()

  const sizeCard = page.locator('.garage-size-card')
  await sizeCard.getByRole('button', { name: 'Edit geometry' }).click()
  await page.getByLabel('Head angle · ° (Size M)').fill('64')
  await page.getByLabel('Reach · mm (Size M)').fill('')
  await page.getByLabel('BB height · mm (Size M)').fill('350')
  await sizeCard.getByRole('button', { name: 'Save geometry' }).click()

  await expect(sizeCard.getByText('64.0 °')).toBeVisible()
  await expect(sizeCard.locator('.garage-dimensions')).toContainText('350 mm')
  await expect(sizeCard.locator('.garage-dimensions')).toContainText('Not recorded')

  await page.getByLabel('Size label *').fill('L')
  await page.getByLabel('Reach · mm').last().fill('490')
  await page.getByRole('button', { name: 'Add frame size' }).click()
  await expect(page.locator('.garage-size-card')).toHaveCount(2)
  await expect(page.locator('.garage-size-card').nth(1)).toContainText('490 mm')
  await expect(page.locator('.garage-size-card').first()).toContainText('64.0 °')
})


test('edits an existing suspension model in place instead of creating a duplicate', async ({ page }) => {
  await page.goto('/')
  await page.getByRole('button', { name: 'Bike Garage' }).click()
  await page.getByRole('button', { name: /Add a bike/ }).click()
  await page.getByLabel('Profile name *').fill('Suspension edit test bike')
  await page.getByLabel('First frame size *').fill('M')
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

  const configurationRows = page.locator('.suspension-configuration-row')
  await expect(configurationRows).toHaveCount(1)
  await expect(configurationRows.first()).toContainText('65 mm stroke')

  await configurationRows.first().getByRole('button', { name: 'Run & save analysis' }).click()
  await expect(page.locator('.garage-inline-success')).toContainText('Analysis snapshot saved')
  await expect(page.locator('.analysis-count strong')).toHaveText('1')

  await configurationRows.first().getByRole('button', { name: 'Edit setup' }).click()
  await expect(page.getByLabel('Suspension frame size')).toBeDisabled()
  await expect(page.getByLabel('Rear shock stroke · mm')).toHaveValue('65')
  await expect(page.getByLabel('Main pivot X · mm')).toHaveValue('0')
  await page.getByLabel('Suspension model name').fill('Revised rear suspension')
  await page.getByLabel('Rear shock stroke · mm').fill('70')
  await page.getByLabel('Main pivot X · mm').fill('5')
  await page.getByRole('button', { name: 'Update suspension setup' }).click()

  await expect(configurationRows).toHaveCount(1)
  await expect(configurationRows.first()).toContainText('Revised rear suspension')
  await expect(configurationRows.first()).toContainText('70 mm stroke')
  await expect(page.getByText(/Previous AnalysisRun snapshots remain unchanged/)).toBeVisible()
  await expect(page.locator('.analysis-count strong')).toHaveText('1')

  await configurationRows.first().getByRole('button', { name: 'Edit setup' }).click()
  await page.getByLabel('Suspension mechanism').selectOption('four-bar')
  await page.getByLabel('Crank pivot X · mm').fill('0')
  await page.getByLabel('Crank pivot Y · mm').fill('0')
  await page.getByLabel('Rocker pivot X · mm').fill('120')
  await page.getByLabel('Rocker pivot Y · mm').fill('0')
  await page.getByLabel('Crank length · mm').fill('45')
  await page.getByLabel('Coupler length · mm').fill('150')
  await page.getByLabel('Rocker length · mm').fill('100')
  await page.getByLabel('Top-out crank angle · °').fill('60')
  await page.getByLabel('Axle local X · mm').fill('80')
  await page.getByLabel('Axle local Y · mm').fill('20')
  await page.getByLabel('Shock attachment link').selectOption('coupler')
  await page.getByLabel('Assembly branch').selectOption('-1')
  await page.getByLabel('Moving shock eye local X · mm').fill('70')
  await page.getByLabel('Moving shock eye local Y · mm').fill('45')
  await page.getByLabel('Fixed shock eye X · mm').fill('80')
  await page.getByLabel('Fixed shock eye Y · mm').fill('110')
  await page.getByRole('button', { name: 'Update suspension setup' }).click()

  await expect(configurationRows).toHaveCount(1)
  await expect(configurationRows.first()).toContainText('four-bar')
  await expect(page.locator('.analysis-count strong')).toHaveText('1')
  await expect(page.getByRole('alert')).toHaveCount(0)
})


test('requires confirmation before deleting a bike profile', async ({ page }) => {
  await page.goto('/')
  await page.getByRole('button', { name: 'Bike Garage' }).click()
  await page.getByRole('button', { name: /Add a bike/ }).click()
  await page.getByLabel('Profile name *').fill('Delete confirmation test bike')
  await page.getByLabel('First frame size *').fill('M')
  await page.getByRole('button', { name: 'Create bike profile' }).click()

  const bikeCard = page.getByRole('button', { name: /Delete confirmation test bike/ })
  await expect(bikeCard).toBeVisible()
  await page.getByRole('button', { name: 'Delete profile' }).click()
  const confirmation = page.getByRole('alertdialog')
  await expect(confirmation.getByText('Delete Delete confirmation test bike?')).toBeVisible()
  await expect(confirmation.getByText(/AnalysisRun snapshots are retained separately/)).toBeVisible()
  await confirmation.getByRole('button', { name: 'Cancel' }).click()
  await expect(bikeCard).toBeVisible()

  await page.getByRole('button', { name: 'Delete profile' }).click()
  await page.getByRole('alertdialog').getByRole('button', { name: 'Delete bike profile' }).click()
  await expect(page.getByText('No bike profiles yet. Create one above or import a JSON profile.')).toBeVisible()
})


test('preserves Chinese bike profile names in JSON export filenames', async ({ page }) => {
  await page.goto('/')
  await page.getByRole('button', { name: 'Bike Garage' }).click()
  await page.getByRole('button', { name: /Add a bike/ }).click()
  await page.getByLabel('Profile name *').fill('山地车架参数档案')
  await page.getByLabel('First frame size *').fill('L')
  await page.getByRole('button', { name: 'Create bike profile' }).click()

  const downloadPromise = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Export JSON' }).click()
  const download = await downloadPromise
  expect(download.suggestedFilename()).toBe('山地车架参数档案.json')
})


test('shows a plain device-only status when account sync is not configured', async ({ page }) => {
  await page.goto('/')
  const accountSummary = page.getByText('Account sync · not configured')
  await expect(accountSummary).toBeVisible()
  await accountSummary.click()
  await expect(page.getByText("Account sync isn't configured for this site.")).toBeVisible()
  await expect(page.getByText(/not uploaded from this site/)).toBeVisible()
  await expect(page.getByText(/Add your Supabase project URL/)).toHaveCount(0)

  await page.getByRole('button', { name: 'Bike Garage' }).click()
  await expect(page.getByText('Device-only storage')).toBeVisible()
  await expect(page.getByText(/Nothing is uploaded automatically/)).toBeVisible()
})


test('clears suspension coordinates when a new draft changes frame-size coordinate systems', async ({ page }) => {
  await page.goto('/')
  await page.getByRole('button', { name: 'Bike Garage' }).click()
  await page.getByRole('button', { name: /Add a bike/ }).click()
  await page.getByLabel('Profile name *').fill('Frame-size coordinate test bike')
  await page.getByLabel('First frame size *').fill('M')
  await page.getByRole('button', { name: 'Create bike profile' }).click()

  await page.getByLabel('Size label *').fill('L')
  await page.getByRole('button', { name: 'Add frame size' }).click()
  await expect(page.getByText('Size L', { exact: true })).toBeVisible()

  await page.getByLabel('Rear shock stroke · mm').fill('65')
  await page.getByLabel('Main pivot X · mm').fill('123')
  await page.getByLabel('Main pivot Y · mm').fill('45')
  await page.getByLabel('Suspension frame size').selectOption({ label: 'L' })

  await expect(page.getByLabel('Main pivot X · mm')).toHaveValue('')
  await expect(page.getByLabel('Main pivot Y · mm')).toHaveValue('')
  await expect(page.getByLabel('Rear shock stroke · mm')).toHaveValue('65')
  await expect(page.getByText(/Re-enter geometry measured in this frame size coordinate system/)).toBeVisible()
})
