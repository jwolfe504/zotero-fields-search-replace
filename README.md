# Field Search & Replace for Zotero

I created this plugin with help from ChatGPT to address a limitation I’d run into for years in Zotero. I needed a way to find and replace text in bulk across my library, which now contains more than 14,000 entries. The plugin has worked well for me, but use it at your own risk.


Install `zotero-fields-search-replace.xpi` from **Tools → Plugins → gear menu → Install Plugin From File**, then open **Tools → Field Search & Replace…**.

Expand **Help** at the bottom of the plugin window for operator definitions, replacement examples, and instructions for previewing and applying changes.

1. Choose a library and a field such as Title, Loc. in archive, or Language. Use **+** and **−** to add and remove conditions. Choose whether to match all conditions or any condition.
2. Use **Search** to list matching items. The operators are **is**, **contains**, **is not**, **does not contain**, **is empty**, and **is not empty**. Matching ignores case unless you enable **Match case**.
3. Choose one or more fields under **Replace in matched items**. **Replace text** changes every literal occurrence of the specified text. **Set entire field** can fill an empty field, overwrite it, or clear it by leaving the new text blank.
4. Select **Preview changes** to review before and after values, then **Apply changes** to confirm the batch. The preview displays up to 200 changes and reports the full count.

The search covers regular bibliographic items in the chosen library. Each search condition requires its field to exist on the item type, even for negative or empty-field operators. Replacement skips fields that the item type does not support.

The manifest targets Zotero 7 through 11. The workflow was tested on Zotero 11 beta in a temporary profile. Updates are installed manually from a new XPI.

See [DEVELOPERS.md](DEVELOPERS.md) for the source layout, build command, and smoke test. The guide is also included in the XPI.
