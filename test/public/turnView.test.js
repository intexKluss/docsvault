import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { setVaults, toolGroupLabel, toolLabel, workStepsLabel } from '../../public/chat/turnView.js';

describe('toolLabel', function () {
  it('names the search query while running and when done', function () {
    var item = { tool: 'otris_search', arguments: { query: 'Gadget Feld lesen' } };

    assert.equal(toolLabel(item), 'Durchsuche Doku: Gadget Feld lesen');
    assert.equal(toolLabel({ ...item, status: 'completed' }), 'Doku durchsucht: Gadget Feld lesen');
  });

  it('names the read path of a vault tool', function () {
    var item = { tool: 'bc_read', status: 'completed', arguments: { path: 'handbuch/mappen.md', locator: 'L12' } };

    assert.equal(toolLabel(item), 'Gelesen: handbuch/mappen.md');
  });

  it('names section and subfolder of list and overview', function () {
    assert.equal(toolLabel({ tool: 'otris_list', status: 'completed', arguments: { section: 'Portalscript' } }), 'Verzeichnis durchsucht: Portalscript');
    assert.equal(toolLabel({ tool: 'otris_list', status: 'completed', arguments: { section: 'Portalscript', subfolder: 'Gadgets', max_results: 100 } }), 'Verzeichnis durchsucht: Portalscript/Gadgets');
    assert.equal(toolLabel({ tool: 'otris_overview', arguments: { section: 'Portalscript' } }), 'Lade Übersicht: Portalscript');
    assert.equal(toolLabel({ tool: 'otris_overview', arguments: {} }), 'Lade Übersicht');
  });

  it('prefers the workspace tool names over the vault suffixes', function () {
    assert.equal(toolLabel({ tool: 'workspace_read', status: 'completed', arguments: { path: 'rechnung.js' } }), 'Datei gelesen: rechnung.js');
    assert.equal(toolLabel({ tool: 'workspace_list', status: 'completed', arguments: {} }), 'Arbeitsordner gelesen');
    assert.equal(toolLabel({ tool: 'workspace_write', arguments: { path: 'neu/a.js', content: 'x' } }), 'Schreibe Datei: neu/a.js');
    assert.equal(toolLabel({ tool: 'workspace_delete', status: 'failed', arguments: { path: 'a.js' } }), 'Lösche Datei: a.js');
  });

  it('shows the first result line of docsvault_check when done', function () {
    var item = { tool: 'docsvault_check', arguments: { path: 'rechnung.js' } };

    assert.equal(toolLabel(item), 'Prüfe Code: rechnung.js');
    assert.equal(toolLabel({ ...item, status: 'completed', result: '2 Fehler in rechnung.js\nZeile 12, Spalte 9: x (TS2551)' }), 'Code geprüft: 2 Fehler in rechnung.js');
    assert.equal(toolLabel({ tool: 'docsvault_check', arguments: { code: 'var a;' } }), 'Prüfe Code');
  });

  it('names the skill of docsvault_skill', function () {
    var item = { tool: 'docsvault_skill', arguments: { name: 'docsSearch' } };

    assert.equal(toolLabel(item), 'Lese Skill: docsSearch');
    assert.equal(toolLabel({ ...item, status: 'completed' }), 'Skill gelesen: docsSearch');
  });

  it('names the vault of a vault tool from the vault list of the server', function () {
    setVaults([{ toolPrefix: 'squeeze', name: 'Squeeze' }, { toolPrefix: 'otris', name: 'otris' }, { toolPrefix: 'breeze', name: 'Breeze Invoice' }, { toolPrefix: 'intex_regeln', name: 'Intex Regeln' }]);

    assert.equal(toolLabel({ tool: 'squeeze_search', status: 'completed', arguments: { query: 'User Exit' } }), 'Suche in Squeeze: User Exit');
    assert.equal(toolLabel({ tool: 'otris_read', arguments: { path: 'Handbücher/Gadgets/Aufbau eines Gadgets' } }), 'Lese in otris: Aufbau eines Gadgets');
    assert.equal(toolLabel({ tool: 'otris_read', status: 'completed', arguments: { path: 'Handbücher/Gadgets/Aufbau eines Gadgets', locator: 'L12' } }), 'Gelesen in otris: Aufbau eines Gadgets');
    assert.equal(toolLabel({ tool: 'squeeze_read', status: 'completed', arguments: { path: 'SQUEEZE/userexit.md' } }), 'Gelesen in Squeeze: userexit');
    assert.equal(toolLabel({ tool: 'breeze_overview', status: 'completed', arguments: { section: 'Start' } }), 'Übersicht von Breeze Invoice: Start');
    assert.equal(toolLabel({ tool: 'breeze_overview', arguments: {} }), 'Lade Übersicht von Breeze Invoice');
    assert.equal(toolLabel({ tool: 'intex_regeln_list', status: 'completed', arguments: { section: 'Regeln' } }), 'Verzeichnis von Intex Regeln: Regeln');
    assert.equal(toolLabel({ tool: 'workspace_read', status: 'completed', arguments: { path: 'a.js' } }), 'Datei gelesen: a.js');
    assert.equal(toolLabel({ tool: 'bc_search', arguments: { query: 'Beleg' } }), 'Durchsuche Doku: Beleg');
    setVaults([]);
  });

  it('falls back to the tool name and survives missing arguments', function () {
    assert.equal(toolLabel({ tool: 'fremd_tool', arguments: { path: 'x' } }), 'fremd_tool');
    assert.equal(toolLabel({ tool: 'workspace_list', arguments: null }), 'Lese Arbeitsordner');
  });
});

describe('workStepsLabel', function () {
  it('counts thoughts and tool calls with singular and plural', function () {
    assert.equal(workStepsLabel(2, 5), 'Arbeitsschritte: 2 Gedanken, 5 Toolaufrufe');
    assert.equal(workStepsLabel(1, 1), 'Arbeitsschritte: 1 Gedanke, 1 Toolaufruf');
  });

  it('leaves out empty counts', function () {
    assert.equal(workStepsLabel(0, 3), 'Arbeitsschritte: 3 Toolaufrufe');
    assert.equal(workStepsLabel(2, 0), 'Arbeitsschritte: 2 Gedanken');
    assert.equal(workStepsLabel(0, 0), 'Arbeitsschritte');
  });

  it('adds failed calls and the duration of the turn', function () {
    assert.equal(workStepsLabel(5, 245, 48, 151433), 'Arbeitsschritte: 5 Gedanken, 245 Toolaufrufe, 48 fehlgeschlagen, 2 min 31 s');
    assert.equal(workStepsLabel(0, 1, 0, 4200), 'Arbeitsschritte: 1 Toolaufruf, 4 s');
    assert.equal(workStepsLabel(1, 0, 0, null), 'Arbeitsschritte: 1 Gedanke');
  });
});

describe('toolGroupLabel', function () {
  it('counts the calls and names the tool without details', function () {
    setVaults([{ toolPrefix: 'bc', name: 'DEXPRO Business Central' }]);

    assert.equal(toolGroupLabel('bc_list', 12), '12× Verzeichnis von DEXPRO Business Central');
    assert.equal(toolGroupLabel('bc_read', 47), '47× Gelesen in DEXPRO Business Central');
    assert.equal(toolGroupLabel('workspace_read', 2), '2× Datei gelesen');
    setVaults([]);
  });
});
