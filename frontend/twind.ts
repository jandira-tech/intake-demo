// The utility classes are generated in the browser by Twind, as they were when
// the page loaded it from cdn.twind.style. It is bundled here instead.
import { install } from "@twind/core";
import presetAutoprefix from "@twind/preset-autoprefix";
import presetTailwind from "@twind/preset-tailwind";

export default function installTwind(): void {
  install({ presets: [presetAutoprefix(), presetTailwind()] });
}
