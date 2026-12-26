import type { GeoCoordinate } from "../geo/geo-coordinate.ts";
import { ImmersiveMapProjection as projection } from "../geo/immersive-map-projection.ts";
import { LabelFrameRecordLayout as L } from "../labels/base/base-label-cache.ts";
import type { BaseLabelPrepare } from "../labels/subsystems/base-label-prepare.ts";
import type { LabelOpacityFrame } from "../style/theme.ts";
import type { TextLabelPlacementInput } from "../tile/store/prepared-labels.ts";
import type { Tile } from "../tile/tile.ts";
import type { ImmersiveMapScreenPoint } from "./immersive-map-selection.ts";

/** A named point or place in the last screen layout. IDs stay lossless at 64 bits. */
export interface ImmersiveMapLabelHit {
  readonly name: string;
  readonly category: string | null;
  readonly featureId: string | null;
  readonly poi: boolean;
  readonly nearby: boolean;
  readonly coordinate: GeoCoordinate;
}

interface Viewport {
  readonly width: number;
  readonly height: number;
  readonly drawWidth: number;
  readonly drawHeight: number;
  readonly pixelsPerPoint: number;
  readonly opacity: LabelOpacityFrame;
}

interface Match {
  hit: ImmersiveMapLabelHit;
  rank: number;
  distance: number;
}

function coordinate(tile: Tile, uv: readonly [number, number]): GeoCoordinate {
  const side = 2 ** tile.z;
  const x = (tile.x + uv[0]) / side;
  const y = (tile.y + uv[1]) / side;
  return {
    latitude: projection.latitudeFromNormalizedWorldY(y) * (180 / Math.PI),
    longitude: projection.longitudeFromNormalizedWorldX(x) * (180 / Math.PI),
  };
}

function pickable(
  input: TextLabelPlacementInput,
  opacity: LabelOpacityFrame,
  alpha: number,
) {
  const pick = input.pick;
  if (!pick) return null;
  const strength = pick.opacity * (pick.poi ? opacity.pois : opacity.names);
  return strength * alpha > 0.01 ? pick : null;
}

// Use the same anchor, size and perspective factor as labelVertex. The layout includes
// the icon, the wrapped name and the roof/terrain lift, and is read only on a tap.
export function pickScreenLabel(
  prepare: BaseLabelPrepare,
  viewport: Viewport,
  point: ImmersiveMapScreenPoint,
  radius: number,
): ImmersiveMapLabelHit | null {
  const { width, height, drawWidth, drawHeight, pixelsPerPoint, opacity } = viewport;
  if (!(width > 0 && height > 0 && drawWidth > 0 && drawHeight > 0)) return null;
  if (!(point.x >= 0 && point.y >= 0 && point.x < width && point.y < height)) return null;
  if (!Number.isFinite(radius) || radius < 0) return null;
  const sx = width / drawWidth;
  const sy = height / drawHeight;
  const { baseCache: cache, spans } = prepare;
  const data = cache.frameRecords;
  let best: Match | undefined;
  for (let span = 0; span + 1 < spans.length; span += 2) {
    for (let i = spans[span]!; i < spans[span + 1]!; i++) {
      const r = i * L.floats;
      if (!prepare.isBaseLabelVisible(i) || !data[r + L.visible]) continue;
      const scale = data[r + L.perspectiveScale]! * pixelsPerPoint * 0.5;
      const x = data[r + L.screenX]! * sx;
      const y = (drawHeight - data[r + L.screenY]!) * sy;
      const dx = point.x - x;
      const dy = point.y - y;
      const halfWidth = data[r + L.sizeX]! * scale * sx;
      const halfHeight = data[r + L.sizeY]! * scale * sy;
      if (!(halfWidth > 0 && halfHeight > 0)) continue;
      if (x + halfWidth <= 0 || x - halfWidth >= width) continue;
      if (y + halfHeight <= 0 || y - halfHeight >= height) continue;
      const gap = Math.max(Math.abs(dx) - halfWidth, Math.abs(dy) - halfHeight);
      if (!(gap <= radius)) continue;
      const owner = cache.tileRecords[cache.tileSlots[i]!]!;
      const input = owner.resident.gpu.meta.labels.text.placementInputs[i - owner.start]!;
      const pick = pickable(input, opacity, data[r + L.fadeAlpha]!);
      if (!pick) continue;
      const nearby = gap > 0;
      const rank = (nearby ? 2 : 0) + (pick.poi ? 0 : 1);
      const distance = dx * dx + dy * dy;
      if (best && (rank > best.rank || (rank === best.rank && distance >= best.distance))) continue;
      const { name, featureId, category, poi } = pick;
      const anchor = coordinate(owner.resident.tile, input.uv);
      best = { rank, distance, hit: { name, featureId, category, poi, nearby, coordinate: anchor } };
    }
  }
  return best?.hit ?? null;
}
