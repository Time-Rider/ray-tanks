import { expect, type Locator, type Page } from "@playwright/test";

// The game's own controls, used as a player would: the mode buttons, the styled dropdowns, and the choice sliders.

export const MODE_NAMES = { "clear-sight": "Clear Sight", "fog-of-war": "Fog of War", periscope: "Periscope" } as const;
export type ModeId = keyof typeof MODE_NAMES;

/** The mode's button on the arena's bar. */
export function modeButton(page: Page, mode: ModeId): Locator {
  return page.getByRole("group", { name: "Mode" }).getByRole("button", { name: MODE_NAMES[mode], exact: true });
}

export async function chooseMode(page: Page, mode: ModeId): Promise<void> {
  await modeButton(page, mode).click();
}

/** The arena's map dropdown: its button, named "Map" and the chosen map. */
export function mapPicker(page: Page): Locator {
  return page.getByRole("button", { name: /^Map / });
}

/** Opens a styled dropdown with its button and chooses the option named `option`. */
export async function chooseFromDropdown(page: Page, button: Locator, option: string): Promise<void> {
  await button.click();
  await page.getByRole("listbox").getByRole("option", { name: option, exact: true }).click();
}

export async function chooseMap(page: Page, map: string): Promise<void> {
  await chooseFromDropdown(page, mapPicker(page), map);
}

/** Moves a choice slider in the settings to `value` with the keyboard, as its own keys allow. */
export async function chooseOnSlider(slider: Locator, value: string): Promise<void> {
  await slider.focus();
  await slider.press("Home");

  for (let step = 0; step < 10 && await slider.getAttribute("aria-valuetext") !== value; step++) {
    await slider.press("ArrowRight");
  }

  await expect(slider).toHaveAttribute("aria-valuetext", value);
}
