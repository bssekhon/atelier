// Atelier: export variables. Saves this file's variables as JSON in the shape of Figma's REST endpoint
// GET /v1/files/:key/variables/local, which only Enterprise seats can call. Atelier's Figma import and
// "Update from Figma" accept the file. Nothing is sent anywhere.

figma.showUI(__html__, { width: 380, height: 360, themeColors: true });

function modeList(c) {
  return c.modes.map(function (m) { return { modeId: m.modeId, name: m.name }; });
}

function collectionJson(c) {
  return { id: c.id, name: c.name, key: c.key, modes: modeList(c), defaultModeId: c.defaultModeId, remote: !!c.remote, hiddenFromPublishing: !!c.hiddenFromPublishing, variableIds: c.variableIds.slice() };
}

function variableJson(v) {
  return {
    id: v.id, name: v.name, key: v.key, variableCollectionId: v.variableCollectionId, resolvedType: v.resolvedType,
    valuesByMode: JSON.parse(JSON.stringify(v.valuesByMode)), remote: !!v.remote, description: v.description || '',
    hiddenFromPublishing: !!v.hiddenFromPublishing, scopes: (v.scopes || []).slice(),
  };
}

// Variable ids that layers point at (fills, strokes, radius, spacing, text size…), including inside paints.
function gather(value, ids, depth) {
  if (!value || typeof value !== 'object' || depth > 6) return;
  if (Array.isArray(value)) { for (var i = 0; i < value.length; i++) gather(value[i], ids, depth + 1); return; }
  if (value.type === 'VARIABLE_ALIAS' && typeof value.id === 'string') { ids.add(value.id); return; }
  for (var k in value) gather(value[k], ids, depth + 1);
}

async function collect(includeLibrary) {
  var collections = {};
  var variables = {};
  var cols = await figma.variables.getLocalVariableCollectionsAsync();
  for (var i = 0; i < cols.length; i++) collections[cols[i].id] = collectionJson(cols[i]);
  var queue = await figma.variables.getLocalVariablesAsync();
  var libraryUsed = 0;

  if (includeLibrary) {
    figma.ui.postMessage({ type: 'progress', text: 'Looking through every page for library variables…' });
    await figma.loadAllPagesAsync();
    var ids = new Set();
    var nodes = figma.root.findAll(function (n) { return true; });
    for (var j = 0; j < nodes.length; j++) {
      var n = nodes[j];
      if (n.boundVariables) gather(n.boundVariables, ids, 0);
      if ('fills' in n && Array.isArray(n.fills)) gather(n.fills, ids, 0);
      if ('strokes' in n && Array.isArray(n.strokes)) gather(n.strokes, ids, 0);
    }
    var known = new Set(queue.map(function (v) { return v.id; }));
    for (var id of ids) {
      if (known.has(id)) continue;
      var lv = await figma.variables.getVariableByIdAsync(id);
      if (lv) { queue.push(lv); libraryUsed++; }
    }
  }

  // Variables, plus any variable another one points at (aliases), wherever it lives.
  while (queue.length) {
    var v = queue.shift();
    if (variables[v.id]) continue;
    variables[v.id] = variableJson(v);
    if (!collections[v.variableCollectionId]) {
      var c = await figma.variables.getVariableCollectionByIdAsync(v.variableCollectionId);
      if (c) collections[c.id] = collectionJson(c);
      else {
        var modes = Object.keys(v.valuesByMode);
        collections[v.variableCollectionId] = {
          id: v.variableCollectionId, name: 'Library variables', modes: modes.map(function (m, k) { return { modeId: m, name: k === 0 ? 'Default' : 'Mode ' + (k + 1) }; }),
          defaultModeId: modes[0], remote: true, variableIds: [],
        };
      }
    }
    var values = v.valuesByMode;
    for (var m in values) {
      var val = values[m];
      if (val && val.type === 'VARIABLE_ALIAS' && !variables[val.id]) {
        var t = await figma.variables.getVariableByIdAsync(val.id);
        if (t) queue.push(t);
      }
    }
  }

  var fileKey = null;
  try { fileKey = figma.fileKey || null; } catch (e) { fileKey = null; }
  return {
    format: 'atelier-figma-variables', version: 1, fileName: figma.root.name, fileKey: fileKey,
    exportedUtc: new Date().toISOString(), status: 200, error: false,
    meta: { variableCollections: collections, variables: variables },
    counts: { collections: Object.keys(collections).length, variables: Object.keys(variables).length, library: libraryUsed },
  };
}

figma.ui.onmessage = async function (msg) {
  if (msg.type === 'export') {
    try { figma.ui.postMessage({ type: 'done', data: await collect(!!msg.includeLibrary) }); }
    catch (e) { figma.ui.postMessage({ type: 'error', text: String(e && e.message || e) }); }
  } else if (msg.type === 'close') figma.closePlugin();
};
