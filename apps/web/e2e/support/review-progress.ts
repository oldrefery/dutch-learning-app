import { expect, type Page } from '@playwright/test'

export async function expectReviewCount(
  page: Page,
  count: number
): Promise<void> {
  // The smoke tests target the deployed site, which can run an earlier build.
  const current = page.getByText(`Reviews in a row · ${count}`, { exact: true })
  const legacy = page.getByText(`Repetition ${count} of 3 to established`, {
    exact: true,
  })
  await expect(current.or(legacy)).toBeVisible()
}
