var chromeHandle;
var dialogs = new Map();
var menuID = 'field-search-replace-menu';

function startup({ rootURI }) {
  const registrar = Cc['@mozilla.org/addons/addon-manager-startup;1']
    .getService(Ci.amIAddonManagerStartup);
  chromeHandle = registrar.registerChrome(Services.io.newURI(rootURI + 'manifest.json'), [
    ['content', 'field-search-replace', 'content/']
  ]);
  for (const window of Zotero.getMainWindows()) onMainWindowLoad({ window });
}

function onMainWindowLoad({ window }) {
  const doc = window.document;
  const menu = doc.getElementById('menu_ToolsPopup');
  if (!menu || doc.getElementById(menuID)) return;
  const entry = doc.createXULElement('menuitem');
  entry.id = menuID;
  entry.setAttribute('label', 'Field Search & Replace…');
  entry.addEventListener('command', () => openEditor(window));
  menu.appendChild(entry);
}

function onMainWindowUnload({ window }) {
  dialogs.get(window)?.close();
  dialogs.delete(window);
}

function shutdown() {
  for (const window of Zotero.getMainWindows()) {
    window.document.getElementById(menuID)?.remove();
    onMainWindowUnload({ window });
  }
  chromeHandle?.destruct();
}

function openEditor(window) {
  const existing = dialogs.get(window);
  if (existing && !existing.closed) {
    existing.focus();
    return;
  }
  const pane = window.ZoteroPane;
  const selected = typeof pane?.getSelectedLibraryIDs === 'function'
    ? pane.getSelectedLibraryIDs()?.[0]
    : pane?.getSelectedLibraryID?.();
  const editor = window.openDialog('chrome://field-search-replace/content/editor.html',
    'field-search-replace', 'chrome,dialog=no,centerscreen,resizable,width=960,height=740');
  dialogs.set(window, editor);
  initializeOnLoad(editor, selected);
  return editor;
}

function initializeOnLoad(editor, selected) {
  editor.addEventListener('load', () => initializeEditor(editor, selected), { once: true });
}

function resolveField(item, field) {
  const fields = Zotero.ItemFields;
  const id = fields.getFieldIDFromTypeAndBase(item.itemTypeID, field) || field;
  return fields.isValidForType(id, item.itemTypeID) ? id : null;
}

function fieldText(item, field, raw = false) {
  return String(item.getField(field, raw) ?? '');
}

function literalPattern(text, matchCase) {
  const escaped = text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(escaped, matchCase ? 'gu' : 'giu');
}

function matches(item, criteria) {
  if (item.deleted || !item.isRegularItem()) return false;
  return criteria.rules[criteria.join](rule => {
    const field = resolveField(item, rule.field);
    if (field === null) return false;
    const value = fieldText(item, field);
    const exact = criteria.matchCase
      ? value === rule.text
      : value.toLowerCase() === rule.text.toLowerCase();
    switch (rule.operator) {
      case 'is': return exact;
      case 'is not': return !exact;
      case 'contains': return value.search(rule.pattern) !== -1;
      case 'does not contain': return value.search(rule.pattern) === -1;
      case 'is empty': return value.trim() === '';
      case 'is not empty': return value.trim() !== '';
    }
  });
}

function planChanges(item, criteria) {
  const changes = [];
  const targets = new Map();
  for (const rule of criteria.replacements) {
    const field = resolveField(item, rule.field);
    if (field === null) continue;
    if (targets.has(field)) {
      throw new Error(`Two replacement rows target the same field on “${item.getDisplayTitle()}”.`);
    }
    targets.set(field, rule);
  }
  for (const [field, rule] of targets) {
    const before = fieldText(item, field);
    const input = rule.mode === 'set'
      ? rule.replacement
      : before.replace(rule.pattern, () => rule.replacement);
    if (before === input) continue;

    // Let Zotero normalize and validate the value without changing the real item.
    const draft = new Zotero.Item(item.itemTypeID);
    const accepted = draft.setField(field, input);
    if (Zotero.ItemFields.getName(field) === 'accessDate' && input.trim()
      && (!accepted || input.trim() === 'CURRENT_TIMESTAMP')) {
      throw new Error(`Use an explicit access date instead of “${input}”, or clear the field.`);
    }
    const after = fieldText(draft, field);
    if (after !== before) {
      changes.push({ field, before, after, input, original: fieldText(item, field, true) });
    }
  }
  return changes;
}

async function applyChanges(preview, criteria) {
  const touched = [];
  try {
    await Zotero.DB.executeTransaction(async () => {
      if (!Zotero.Libraries.get(criteria.libraryID)?.editable) {
        throw new Error('This library is now read-only.');
      }
      // Validate the entire preview before modifying any item.
      for (const entry of preview) {
        const { item, changes } = entry;
        if (item.libraryID !== criteria.libraryID || item.itemTypeID !== entry.type
          || item.dateModified !== entry.modified || !matches(item, criteria)
          || changes.some(change => fieldText(item, change.field, true) !== change.original)) {
          throw new Error('An item changed since the preview. Preview the replacement again.');
        }
      }
      for (const { item, changes } of preview) {
        touched.push(item);
        for (const { field, input } of changes) {
          if (!item.setField(field, input)) {
            throw new Error('Zotero rejected a field change. Preview the replacement again.');
          }
        }
        await item.save();
      }
    });
  } catch (error) {
    for (const item of touched) {
      try {
        await item.reload(['primaryData', 'itemData'], true);
      } catch (reloadError) {
        Zotero.logError(reloadError);
      }
    }
    throw error;
  }
}

function initializeEditor(window, selectedLibraryID) {
  const doc = window.document;
  const byID = id => doc.getElementById(id);
  const form = byID('editor');
  const library = byID('library');
  const results = byID('results');
  const status = byID('status');
  const apply = byID('apply');
  let pending;
  let busy = false;
  const fields = Zotero.ItemFields.getAll().map(field => ({
    value: String(field.id),
    label: Zotero.ItemFields.getLocalizedString(field.id)
  })).sort((a, b) => a.label.localeCompare(b.label));
  const titleID = String(Zotero.ItemFields.getID('title'));

  function element(tag, text = '') {
    const node = doc.createElementNS('http://www.w3.org/1999/xhtml', tag);
    node.textContent = text;
    return node;
  }

  function option(select, value, label) {
    const node = element('option', label);
    node.value = value;
    select.append(node);
  }

  function select(label, choices) {
    const node = element('select');
    node.setAttribute('aria-label', label);
    for (const choice of choices) option(node, choice.value, choice.label);
    return node;
  }

  function textInput(label) {
    const input = element('input');
    input.setAttribute('aria-label', label);
    input.placeholder = label;
    return input;
  }

  function button(label, name, handler) {
    const node = element('button', label);
    node.type = 'button';
    node.setAttribute('aria-label', name);
    node.title = name;
    node.addEventListener('click', handler);
    return node;
  }

  function invalidate(message = 'Search or preview again to see results for these settings.') {
    pending = undefined;
    apply.disabled = true;
    results.replaceChildren();
    results.hidden = true;
    status.textContent = message;
  }

  const operators = ['is', 'contains', 'is not', 'does not contain', 'is empty', 'is not empty'];
  function addRow(container, replacement, after) {
    const row = element('div');
    row.className = 'row';
    const field = select(replacement ? 'Replacement field' : 'Search field', fields);
    field.value = titleID;
    const operation = replacement
      ? select('Replacement mode', [
        { value: 'replace', label: 'Replace text' }, { value: 'set', label: 'Set entire field' }
      ])
      : select('Search operator', operators.map(value => ({ value, label: value })));
    if (!replacement) operation.value = 'contains';
    const text = textInput(replacement ? 'Text to replace' : 'Search text');
    const add = button('+', replacement ? 'Add replacement field' : 'Add search condition', () => {
      addRow(container, replacement, row);
      invalidate();
    });
    const remove = button('−', replacement ? 'Remove replacement field' : 'Remove search condition', () => {
      row.remove();
      refreshRows();
      container.lastElementChild.firstElementChild.focus();
      invalidate();
    });
    const updateRow = () => {
      text.hidden = replacement ? operation.value === 'set' : operation.value.endsWith('empty');
    };
    operation.addEventListener('change', updateRow);
    row.append(field, operation, text);
    if (replacement) row.append(textInput('New text (blank clears or removes text)'));
    row.append(add, remove);
    if (after) after.after(row);
    else container.append(row);
    updateRow();
    refreshRows();
    if (after) field.focus();
  }

  function refreshRows() {
    for (const id of ['rules', 'replacements']) {
      const rows = byID(id).children;
      for (const row of rows) row.lastElementChild.disabled = busy || rows.length === 1;
    }
  }

  function setBusy(value) {
    busy = value;
    for (const control of form.elements) control.disabled = value;
    refreshRows();
    apply.disabled = value || !pending?.changes.length;
  }

  function readCriteria(withReplacements) {
    const matchCase = byID('case').checked;
    const rules = Array.from(byID('rules').children, row => {
      const [field, operator, input] = row.children;
      if (!input.hidden && input.value === '') {
        input.focus();
        throw new Error('Enter search text or choose an empty-field operator.');
      }
      return { field: Number(field.value), operator: operator.value, text: input.value,
        pattern: literalPattern(input.value, matchCase) };
    });
    const replacements = withReplacements ? Array.from(byID('replacements').children, row => {
      const [field, mode, find, replacement] = row.children;
      if (mode.value === 'replace' && find.value === '') {
        find.focus();
        throw new Error('Enter text to replace, or choose Set entire field.');
      }
      return { field: Number(field.value), mode: mode.value, replacement: replacement.value,
        pattern: literalPattern(find.value, matchCase) };
    }) : [];
    if (new Set(replacements.map(rule => rule.field)).size !== replacements.length) {
      throw new Error('Choose a different field for each replacement row.');
    }
    return { libraryID: Number(library.value), matchCase, join: byID('join').value, rules, replacements };
  }

  function showRows(headings, rows) {
    if (!rows.length) return;
    const table = element('table');
    const head = element('thead');
    const body = element('tbody');
    const header = element('tr');
    for (const heading of headings) {
      const th = element('th', heading);
      th.scope = 'col';
      header.append(th);
    }
    head.append(header);
    for (const values of rows) {
      const tr = element('tr');
      for (const value of values) tr.append(element('td', value || '⟨empty⟩'));
      body.append(tr);
    }
    table.append(head, body);
    results.append(table);
    results.hidden = false;
  }

  const displayLimit = 200;
  const count = (n, noun) => `${n.toLocaleString()} ${noun}${n === 1 ? '' : 's'}`;
  const itemLabel = item => `${item.getDisplayTitle() || 'Untitled'} [${item.key}]`;

  async function run(withReplacements) {
    if (busy) return;
    invalidate();
    try {
      const criteria = readCriteria(withReplacements);
      setBusy(true);
      status.textContent = 'Searching…';
      const items = await Zotero.Items.getAll(criteria.libraryID, true);
      const matched = items.filter(item => matches(item, criteria));
      if (!withReplacements) {
        showRows(['Item'], matched.slice(0, displayLimit).map(item => [itemLabel(item)]));
        status.textContent = `${count(matched.length, 'matching item')}.`
          + (matched.length > displayLimit ? ` Showing the first ${displayLimit}.` : '');
        return;
      }
      const changes = [];
      const rows = [];
      let total = 0;
      for (const item of matched) {
        const planned = planChanges(item, criteria);
        if (!planned.length) continue;
        changes.push({ item, type: item.itemTypeID, modified: item.dateModified, changes: planned });
        total += planned.length;
        for (const change of planned) {
          if (rows.length >= displayLimit) break;
          rows.push([itemLabel(item), Zotero.ItemFields.getLocalizedString(change.field),
            change.before, change.after]);
        }
      }
      showRows(['Item', 'Field', 'Before', 'After'], rows);
      const editable = Zotero.Libraries.get(criteria.libraryID).editable;
      status.textContent = `${count(matched.length, 'matching item')}. ${count(total, 'field change')} across ${count(changes.length, 'item')}.`
        + (total > displayLimit ? ` Showing the first ${displayLimit} changes.` : '')
        + (editable ? '' : ' This library is read-only.');
      if (editable) pending = { criteria, changes, total };
    } catch (error) {
      status.textContent = error.message;
    } finally {
      setBusy(false);
    }
  }

  for (const entry of Zotero.Libraries.getAll()) option(library, entry.libraryID, entry.name);
  if (Array.from(library.options).some(entry => entry.value === String(selectedLibraryID))) {
    library.value = selectedLibraryID;
  }
  addRow(byID('rules'), false);
  addRow(byID('replacements'), true);
  form.addEventListener('input', () => invalidate());
  byID('search').addEventListener('click', () => run(false));
  form.addEventListener('submit', event => {
    event.preventDefault();
    run(true);
  });
  apply.addEventListener('click', async () => {
    if (busy || !pending?.changes.length) return;
    const { changes, criteria, total } = pending;
    if (!window.confirm(`Apply ${count(total, 'field change')} to ${count(changes.length, 'item')}?`)) return;
    setBusy(true);
    status.textContent = 'Saving changes…';
    try {
      await applyChanges(changes, criteria);
      invalidate(`Saved ${count(total, 'field change')} across ${count(changes.length, 'item')}.`);
    } catch (error) {
      invalidate(error.message);
    } finally {
      setBusy(false);
    }
  });
}
