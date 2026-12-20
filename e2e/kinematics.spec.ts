import { expect, test } from '@playwright/test'

test('opens the Kinematics Lab and switches between mechanisms', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByRole('heading', { name: /Understand how/ })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Single pivot' })).toBeVisible()

  await page.getByRole('button', { name: 'Four-bar linkage' }).click()
  await expect(page.getByText('Four-bar geometry')).toBeVisible()
  await expect(page.getByText('MODEL VALID')).toBeVisible()
  await expect(page.getByText('Instant centre (X, Y)')).toBeVisible()
})

test('updates the four-bar solver when numeric geometry changes', async ({ page }) => {
  await page.goto('/')
  await page.getByRole('button', { name: 'Four-bar linkage' }).click()

  const crankLength = page.getByLabel('Crank length')
  await crankLength.fill('46')
  await expect(crankLength).toHaveValue('46')
  await expect(page.getByText('MODEL VALID')).toBeVisible()

  await page.getByLabel('Shock attached to').selectOption('rocker')
  await expect(page.getByLabel('Shock attached to')).toHaveValue('rocker')
  await expect(page.getByText('MODEL VALID')).toBeVisible()
})

test('allows direct manipulation of the rocker pivot', async ({ page }) => {
  await page.goto('/')
  await page.getByRole('button', { name: 'Four-bar linkage' }).click()

  const pivotSpacing = page.getByLabel('Pivot spacing')
  const before = Number(await pivotSpacing.inputValue())
  const handle = page.locator('circle[aria-label="Fixed rocker pivot"]')
  await expect(handle).toHaveAttribute('data-drag-target', 'rockerPivot')
  await handle.scrollIntoViewIfNeeded()
  const bounds = await handle.boundingBox()
  expect(bounds).not.toBeNull()

  const x = bounds!.x + bounds!.width / 2
  const y = bounds!.y + bounds!.height / 2
  const hitTag = await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.tagName, { x, y })
  expect(hitTag?.toLowerCase()).toBe('circle')
  await page.mouse.move(x, y)
  await page.mouse.down()
  await expect(page.locator('main')).toHaveAttribute('data-drag-target', 'rockerPivot')
  await page.mouse.move(x + 20, y, { steps: 5 })
  await page.mouse.up()

  await expect.poll(async () => Number(await pivotSpacing.inputValue())).not.toBe(before)
  await expect(page.getByText('MODEL VALID')).toBeVisible()
})

test('reports invalid linkage geometry instead of showing valid metrics', async ({ page }) => {
  await page.goto('/')
  await page.getByRole('button', { name: 'Four-bar linkage' }).click()
  await page.getByLabel('Coupler length').fill('0')

  await expect(page.getByText('CHECK MODEL')).toBeVisible()
  await expect(page.getByText('Crank, coupler and rocker lengths must be positive.')).toBeVisible()
})

test('saves and restores the active workspace from local IndexedDB', async ({ page }) => {
  await page.goto('/')
  await page.getByRole('button', { name: 'Four-bar linkage' }).click()

  const crankLength = page.getByLabel('Crank length')
  await crankLength.fill('47')
  await page.getByRole('button', { name: 'Save' }).click()
  await expect(page.getByText('SAVED LOCALLY')).toBeVisible()

  await crankLength.fill('52')
  await page.getByRole('button', { name: 'Load' }).click()
  await expect(crankLength).toHaveValue('47')
  await expect(page.getByText('LOADED FROM THIS DEVICE')).toBeVisible()
})
