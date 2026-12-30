import { expect, test } from '@playwright/test';

test.describe('KBPP Membership Analyzer E2E', () => {
  test('loads with grouped Adult/Kid cards by default and expands to 4 cards when unchecked', async ({ page }) => {
    await page.goto('');
    await expect(page.getByTestId('person-0')).toBeVisible();
    await expect(page.getByTestId('person-1')).toHaveCount(0);
    await expect(page.getByTestId('person-2')).toBeVisible();
    await expect(page.getByTestId('person-3')).toHaveCount(0);
    await expect(page.getByTestId('results')).toBeHidden();

    // Uncheck both toggles to switch to individual 4-person mode
    await page.getByTestId('chk-adults-together').uncheck();
    await page.getByTestId('chk-kids-together').uncheck();
    for (let i = 0; i < 4; i++) {
      await expect(page.getByTestId(`person-${i}`)).toBeVisible();
    }
  });

  test('runs simulation in Simple view showing Couple Golden/Freedom Eagle and toggles to Mixed views', async ({ page }) => {
    await page.goto('');
    await page.getByTestId('sel-iterations').selectOption('1000');
    await page.getByTestId('btn-run').click();

    const recCard = page.getByTestId('rec-card');
    await expect(recCard).toBeVisible({ timeout: 10_000 });
    await expect(recCard).toContainText('%');
    await expect(page.getByTestId('btn-view-simple')).toHaveAttribute('aria-pressed', 'true');

    // All-You-Can-Play Cap card and Price Drivers section
    const capCard = page.getByTestId('cap-card');
    await expect(capCard).toBeVisible();
    await expect(capCard).toContainText('Freedom add-on');
    await expect(capCard).toContainText('$2,145');

    const driversSection = page.getByTestId('price-drivers');
    await expect(driversSection).toBeVisible();
    await expect(page.getByTestId('chart-drivers')).toBeVisible();

    await expect(page.getByTestId('chart-wins')).toBeVisible();
    await expect(page.getByTestId('chart-hist')).toBeVisible();

    const compareTbl = page.getByTestId('tbl-compare');
    await expect(compareTbl).toBeVisible();
    await expect(compareTbl).toContainText('Couple Golden Eagle');
    await expect(compareTbl).toContainText('Couple Freedom Eagle');
    await expect(compareTbl).not.toContainText('Couple Freedom Eagle · Kids: Eagle add-on');
    await expect(compareTbl).not.toContainText('Couple Freedom Eagle · Kids: Golden add-on');

    // Head-to-head break-even comparator defaults to Family Eagle vs Family Freedom (+$1,230/yr)
    const h2hBox = page.getByTestId('be-head-to-head');
    await expect(h2hBox).toBeVisible();
    await expect(h2hBox).toContainText('+$1,230/yr');
    await expect(page.getByTestId('tbl-h2h')).toBeVisible();
    await expect(page.getByTestId('tbl-breakeven')).toContainText('Family Eagle');
    await expect(page.getByTestId('tbl-breakeven')).toContainText('Family Freedom');

    // Toggle to Mixed (household), Mixed (A1 / A2), and back to Simple
    await page.getByTestId('btn-view-household').click();
    await expect(page.getByTestId('btn-view-household')).toHaveAttribute('aria-pressed', 'true');
    await page.getByTestId('btn-view-detailed').click();
    await expect(page.getByTestId('btn-view-detailed')).toHaveAttribute('aria-pressed', 'true');
    await page.getByTestId('btn-view-simple').click();
    await expect(page.getByTestId('btn-view-simple')).toHaveAttribute('aria-pressed', 'true');

    // Enable Phase 1 Early Bird toggle and re-run → annualized cap drops to $1,839 (2145 * 12/14)
    await page.getByTestId('chk-early-bird').check();
    await page.getByTestId('btn-run').click();
    await expect(page.getByTestId('cap-card')).toContainText('$1,839', { timeout: 10_000 });
  });

  test('validates min <= mode <= max and disables Run on error', async ({ page }) => {
    await page.goto('');
    await page.getByTestId('in-0-openPlay-min').fill('150');
    await expect(page.getByTestId('err-0-openPlay')).toBeVisible();
    await expect(page.getByTestId('btn-run')).toBeDisabled();
  });

  test('recommends Daily for everyone when all usage is 0/0/0', async ({ page }) => {
    await page.goto('');
    for (const p of [0, 2]) {
      for (const param of ['openPlay', 'events', 'courtHours']) {
        for (const bound of ['min', 'mode', 'max']) {
          await page.getByTestId(`in-${p}-${param}-${bound}`).fill('0');
        }
      }
    }
    await page.getByTestId('sel-iterations').selectOption('1000');
    await page.getByTestId('btn-run').click();

    const recCard = page.getByTestId('rec-card');
    await expect(recCard).toBeVisible({ timeout: 10_000 });
    await expect(recCard).toContainText('Daily (both adults)');
    await expect(recCard).toContainText('Kids: Daily ×2');
  });

  test('saves a named scenario and loads it back after reset', async ({ page }) => {
    await page.goto('');
    await page.getByTestId('in-0-openPlay-mode').fill('145');
    await page.getByTestId('in-scenario-name').fill('Heavy Summer');
    await page.getByTestId('btn-save-scenario').click();

    await expect(page.getByTestId('saved-list')).toContainText('Heavy Summer');

    // Reset back to defaults (mode = 100)
    await page.getByTestId('btn-reset').click();
    await expect(page.getByTestId('in-0-openPlay-mode')).toHaveValue('100');

    // Load the saved scenario and confirm mode is restored to 145
    await page.getByTestId('saved-list').getByRole('button', { name: 'Load' }).click();
    await expect(page.getByTestId('in-0-openPlay-mode')).toHaveValue('145');
  });

  test('has no horizontal overflow on desktop or mobile (including 375px)', async ({ page }, testInfo) => {
    if (testInfo.project.name === 'Pixel 7') {
      await page.setViewportSize({ width: 375, height: 812 });
    }
    await page.goto('');
    const beforeOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    );
    expect(beforeOverflow).toBe(true);

    await page.getByTestId('sel-iterations').selectOption('1000');
    await page.getByTestId('btn-run').click();
    await expect(page.getByTestId('rec-card')).toBeVisible({ timeout: 10_000 });

    const afterOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    );
    expect(afterOverflow).toBe(true);
  });

  test('opens Show your work section and displays PERT α', async ({ page }) => {
    await page.goto('');
    await page.getByTestId('sel-iterations').selectOption('1000');
    await page.getByTestId('btn-run').click();
    await expect(page.getByTestId('rec-card')).toBeVisible({ timeout: 10_000 });

    const showWork = page.getByTestId('show-work');
    await showWork.locator('summary').click();
    await expect(showWork).toHaveAttribute('open', '');
    await expect(showWork).toContainText('α');
  });
});
