import type { FlowerTile, Tile } from '@mahjong/core';
import { tileAssetUrl, tileName } from './viewModel';

interface TileFaceProps {
  tile: Tile | FlowerTile;
  className?: string;
  /** 装饰性牌面（按钮内配合 aria-label 使用）为 true，alt 置空。 */
  decorative?: boolean;
}

export function TileFace({ tile, className, decorative = false }: TileFaceProps) {
  return (
    <img
      src={tileAssetUrl(tile)}
      alt={decorative ? '' : tileName(tile)}
      aria-hidden={decorative}
      className={className ? `tile-face ${className}` : 'tile-face'}
      draggable={false}
      loading="eager"
    />
  );
}

interface TileBackProps {
  className?: string;
}

export function TileBack({ className }: TileBackProps) {
  return (
    <span
      className={className ? `tile-back ${className}` : 'tile-back'}
      aria-hidden="true"
      data-testid="tile-back"
    />
  );
}
