# Developer guide

## Source layout

- `manifest.json` defines the extension ID, version, and supported Zotero versions.
- `bootstrap.js` registers the window and Tools menu entry, builds the search and replacement rows, and reads and writes metadata through Zotero.
- `content/editor.html` defines the dialog and the Help section below Results.
- `content/editor.css` styles the dialog in light and dark mode.
- `icons/field-search-replace.svg` is the editable icon source. The 32, 48, and 96 px PNGs are declared in the manifest.

## Search and save flow

`readCriteria` collects the dialog settings. `matches` evaluates the search conditions on regular items in the chosen library. `resolveField` maps base fields to item-type-specific fields through `Zotero.ItemFields`. `planChanges` uses a temporary Zotero item to normalize proposed field values for the preview. After confirmation, `applyChanges` rechecks the preview against the current items and saves the batch in one database transaction.

## Build and install

The source uses plain JavaScript, HTML, and CSS. Run the following from the directory containing the manifest. When inspecting a distributed XPI, extract it as a ZIP archive first.

```sh
node --check bootstrap.js
zip -FS zotero-fields-search-replace.xpi manifest.json bootstrap.js content/editor.html content/editor.css DEVELOPERS.md icons/icon-32.png icons/icon-48.png icons/icon-96.png
unzip -t zotero-fields-search-replace.xpi
```

Keep `manifest.json` and `bootstrap.js` at the archive root. For an update, increment the manifest version and retain the extension ID. In a separate Zotero test profile, open **Tools → Plugins**, then choose **Install Plugin From File** from the gear menu and select the XPI.

## Smoke test

1. Create a disposable Book item titled `A [box] + [box]`. Set Loc. in archive to `Box 12` and leave Language empty.
2. Open **Tools → Field Search & Replace…**. Verify that Help is below Results and expands without changing the form.
3. Search for **Title contains [BOX]** and **Language is empty** with **All conditions** selected. With **Match case** off, the Book should match.
4. Add two replacements. Replace `[box]` with `$&` in Title and set the entire Language field to `en`. Preview and confirm. Zotero should save the literal title `A $& + $&` and the language `en`.
5. Preview another change, then edit its target item in Zotero before applying. Applying should ask for a fresh preview.
