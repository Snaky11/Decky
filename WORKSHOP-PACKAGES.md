# Decky Workshop packages

A `.deckypack` file is UTF-8 JSON. The format contains a data manifest and a single declarative creation. Decky keeps installed packages, drafts, favorites, prior versions and history in the local profile database. It retrieves preview images on demand.

## Manifest version 1

```json
{
  "format": 1,
  "id": "example-session-layout",
  "name": "Session layout",
  "description": "A compact dashboard for picking a game.",
  "creator": "Display name",
  "version": "1.0.0",
  "minVersion": "0.5.0",
  "maxVersion": null,
  "rights": true,
  "previews": [],
  "content": {
    "type": "layout",
    "layout": {
      "widgets": ["continue", "favorites", "retro"],
      "sizes": { "continue": 2 },
      "limits": { "favorites": 6 }
    }
  }
}
```

Use an ID of up to 80 lowercase letters, digits and hyphens. The `decky-` prefix is reserved for bundled creations. Keep the ID for updates and increment the semantic version. Version bounds are inclusive. Name and creator fields are plain text. The browser shows text without interpreting HTML. Package downloads from the online Workshop use the listing's UUID as their local package ID.

| Content type | Payload fields |
| --- | --- |
| `theme`, `big-picture-theme` | `style` with all eleven color fields, bounded appearance controls, and optional `image` |
| `wallpaper` | `image` |
| `cover`, `background` | `image`, optional `target` containing `title` and `platform` |
| `layout`, `widgets` | `layout.widgets`, optional `sizes` and `limits` |
| `icons` | `icons` mapping supported Decky navigation labels to images |
| `collection` | `games` containing up to 500 `title` and optional `platform` selectors |

The Theme Studio exports the complete style object. Its colors are hex strings with six digits. Radius and shadow are bounded integers. Font values are `system`, `serif`, or `mono`, which use the installed Windows system font, Georgia, or Consolas. No font files are packaged. Card shape is `portrait`, `square`, or `landscape`. The studio preserves the Decky mark and wordmark.

Recognized widget IDs are `continue`, `recent`, `favorites`, `added`, `statistics`, `hardware`, `quick`, `shuffle`, and `retro`. Size `1` is half width and `2` is full width on the desktop. Limits from 1 to 12 apply to the four game-list widgets. Big Picture uses the widget order and game limits with its fullscreen shelves.

An image is standard base64 for PNG, JPEG or WebP, with no data-URL prefix. The local reader decodes and re-encodes raster images, strips original metadata, and rejects unsupported formats. Packages are limited to 8 MiB, with up to three previews and 2 MiB of encoded source bytes per image before base64. The online API expects the JPEG images emitted by Decky. Only share assets you have permission to distribute. The local catalog supports up to 500 imported or created packages.

## Apply and revert

Importing validates and previews the package. Install stores it locally. Apply enables a theme, wallpaper, layout, icon set or collection. Use the artwork creation's details to choose a specific game. A Workshop collection matches current catalog entries by name and optional storefront or console. Its membership is separate from personal collections.

Disable or uninstall to remove a creation's effects and return to the underlying settings. **Restore previous version** swaps the stored current and previous package. The most recent prior package is retained. **Restore saved appearance and layouts** turns off Workshop customizations without resetting the prior appearance or dashboard settings.

Archives, filesystem paths, fonts, executable files, scripts, URLs as image sources, external programs, and unknown schema fields have no representation in this format. Images are bundled as data and never extracted to user-supplied paths.
