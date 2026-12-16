// Copyright (c) 2025-2026 Artem Bobkin.
// SPDX-License-Identifier: MIT

import { StyleFileError } from "../style-file/codec.ts";

/**
 * What stands in the map's place when its style file cannot be read: the
 * map draws by the file alone, so without one there is nothing to draw.
 * The element fills the container and says what is wrong with the file,
 * its first problems by their paths.
 */
export function showStyleFileFailure(container: HTMLElement, error: unknown): HTMLElement {
  const element = document.createElement("div");
  element.dataset.immersiveMapStyleFileFailure = "";
  element.setAttribute("role", "alert");
  element.style.cssText =
    "box-sizing:border-box;width:100%;height:100%;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:8px;padding:24px;overflow:auto;" +
    "background:#f4f4f5;color:#27272a;font:14px/1.4 system-ui,sans-serif;text-align:center";
  const title = document.createElement("strong");
  title.textContent = "The map's style file could not be read";
  const message = document.createElement("span");
  // A style file's error lists its problems after its first line: they are listed below.
  message.textContent = (error instanceof Error ? error.message : String(error)).split("\n")[0] ?? "";
  element.append(title, message);
  if (error instanceof StyleFileError) {
    const shown = error.problems.slice(0, maximumProblemsShown);
    for (const problem of shown) {
      const line = document.createElement("code");
      line.textContent = `${problem.path}: ${problem.message}`;
      element.append(line);
    }
    if (error.problems.length > shown.length) {
      const more = document.createElement("span");
      more.textContent = `and ${error.problems.length - shown.length} more`;
      element.append(more);
    }
  }
  container.append(element);
  return element;
}

/** The problems of a file listed in the map's place, the rest counted. */
const maximumProblemsShown = 8;
