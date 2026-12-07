import { expect, test } from '@playwright/test';

test.describe('KBPP Membership Analyzer E2E', () => {
  test('loads with 4 person cards and hidden results', async ({ page }) => {
    await page.goto('');
    for (let i = 0; i < 4; i++) {
      await expect(page.getByTestId(`person-${i}`)).toBeVisible();
    }
    await expect(page.getByTestId('results')).toBeHidden();
  });

  test('runs simulation and displays recommendation, charts, and comparison table', async ({ page }) => {
    await page.goto('');
    await page.getByTestId('btn-run').click();

    const recCard = page.getByTestId('rec-card');
    await expect(recCard).toBeVisible({ timeout: 10_000 });
    await expect(recCard).toContainText('%');

    await expect(page.getByTestId('chart-wins')).toBeVisible();
    await expect(page.getByTestId('chart-hist')).toBeVisible();
    await expect(page.getByTestId('tbl-compare')).toBeVisible();
  });

  test('validates min <= mode <= max and disables Run on error', async ({ page }) => {
    await page.goto('');
    await page.getByTestId('in-0-openPlay-min').fill('150');
    await expect(page.getByTestId('err-0-openPlay')).toBeVisible();
    await expect(page.getByTestId('btn-run')).toBeDisabled();
  });

  test('recommends Daily for everyone when all usage is 0/0/0', async ({ page }) => {
    await page.goto('');
    for (let p = 0; p < 4; p++) {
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

  test('has no horizontal overflow on desktop or mobile (including 375px)', async ({ page, browserName }, testInfo) => {
    void browserName;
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
