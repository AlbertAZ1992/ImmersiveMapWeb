// Copyright (c) 2025-2026 Artem Bobkin.
// SPDX-License-Identifier: MIT

// The page on GitHub Pages: the globe, and the city's 3D models from the
// hosted model archive, which the web map leaves off by default. Nothing
// else: no panel, no samples.
//   npm run dev -w github-app-page

import { ImmersiveMap, ImmersiveMapSettings, ImmersiveMapTilesService } from "@artembobkin/immersive-map";

await ImmersiveMap.create({
  container: document.getElementById("map")!,
  settings: ImmersiveMapSettings.default.modelArchive(ImmersiveMapTilesService.modelArchiveURL),
  // Moscow, from far enough to see the globe.
  camera: { center: [37.6175, 55.752], zoom: 3 },
});
