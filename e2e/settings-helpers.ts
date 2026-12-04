import type { Locator } from "@playwright/test";

/**
 * The settings field labelled `label`, after opening the tab that holds it (fields on other tabs
 * cannot be edited, just as for a user).
 */
export async function setting(dialog: Locator, label: string): Promise<Locator> {
  const field = dialog.getByLabel(label, { exact: true });
  const tab = await field.evaluate((element) => element.closest('[role="tabpanel"]')?.getAttribute("aria-labelledby") ?? null);

  if (tab) {
    await dialog.locator(`#${tab}`).click();
  }

  return field;
}
