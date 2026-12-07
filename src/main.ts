import './styles.css';
import { analyze, type Analysis } from './analysis.ts';
import { simulate, type SimResult } from './simulate.ts';
import { destroyAllCharts } from './ui/charts.ts';
import { createForm } from './ui/form.ts';
import { cancelPendingResults, renderResults } from './ui/results.ts';
import {
  cloneAppState,
  deleteSavedScenario,
  encodeState,
  loadInitialState,
  loadSavedScenarios,
  parseScenarioFile,
  persistSavedScenarios,
  saveState,
  serializeScenarioFile,
  syncGroupedInput,
  upsertSavedScenario,
  type AppState,
  type SavedScenario,
  type ViewMode,
} from './ui/state.ts';

function slugifyFilename(name: string): string {
  const cleaned = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return cleaned || 'kbpp-scenario';
}

function init(): void {
  const formRoot = document.getElementById('form-root');
  const resultsRoot = document.getElementById('results-root');
  const emptyState = document.getElementById('empty-state');
  const runningBanner = document.getElementById('running-banner');
  const runningText = document.getElementById('running-text');

  if (!formRoot || !resultsRoot || !emptyState || !runningBanner || !runningText) {
    throw new Error('Missing required DOM containers');
  }

  let state: AppState = loadInitialState(window.location.hash, window.localStorage);
  let scenarios: SavedScenario[] = loadSavedScenarios(window.localStorage);

  // Cache the last run so toggling Household / Per-person view re-renders instantly.
  let lastRun: {
    sim: SimResult;
    analysis: Analysis;
    snapshot: AppState;
  } | null = null;

  const persist = (): void => {
    saveState(state, window.localStorage);
  };

  const renderCachedResults = (viewMode: ViewMode): void => {
    if (!lastRun) return;
    state.viewMode = viewMode;
    lastRun.snapshot.viewMode = viewMode;
    persist();
    renderResults(
      resultsRoot,
      lastRun.snapshot.input,
      lastRun.snapshot.settings,
      lastRun.snapshot.pricing,
      lastRun.snapshot.inputMode,
      viewMode,
      lastRun.sim,
      lastRun.analysis,
      renderCachedResults,
    );
  };

  const form = createForm(
    formRoot,
    () => state,
    (next) => {
      state = next;
    },
    () => scenarios,
    {
      onChange: () => {
        persist();
      },
      onRun: () => {
        if (!form.validateAll()) return;
        state.input = syncGroupedInput(state.input, state.inputMode);
        persist();

        form.setRunning(true);
        emptyState.hidden = true;
        runningText.textContent = `Running ${state.settings.iterations.toLocaleString('en-US')} simulated years…`;
        runningBanner.hidden = false;

        window.setTimeout(() => {
          try {
            const snapshot = cloneAppState(state);
            const sim = simulate(snapshot.input, snapshot.settings, snapshot.pricing);
            const analysis = analyze(sim);
            lastRun = { sim, analysis, snapshot };
            renderResults(
              resultsRoot,
              snapshot.input,
              snapshot.settings,
              snapshot.pricing,
              snapshot.inputMode,
              snapshot.viewMode,
              sim,
              analysis,
              renderCachedResults,
            );
            form.showCorrelationError(null);
          } catch (err) {
            const message = err instanceof Error ? err.message : 'Simulation failed';
            form.showCorrelationError(message);
            if (resultsRoot.innerHTML.trim() === '') {
              emptyState.hidden = false;
            }
          } finally {
            runningBanner.hidden = true;
            form.setRunning(false);
          }
        }, 0);
      },
      onReset: () => {
        cancelPendingResults();
        lastRun = null;
        persist();
        destroyAllCharts();
        resultsRoot.hidden = true;
        resultsRoot.innerHTML = '';
        emptyState.hidden = false;
        if (window.location.hash) {
          window.history.replaceState(null, '', window.location.pathname + window.location.search);
        }
      },
      onShare: () => {
        if (!form.validateAll()) {
          form.showShareMessage('Fix validation errors before sharing.');
          return;
        }
        state.input = syncGroupedInput(state.input, state.inputMode);
        const encoded = encodeState(state);
        const url = `${window.location.origin}${window.location.pathname}${window.location.search}#s=${encoded}`;
        window.history.replaceState(null, '', `#s=${encoded}`);
        if (navigator.clipboard?.writeText) {
          navigator.clipboard
            .writeText(url)
            .then(() => form.showShareMessage('Shareable URL copied to clipboard!'))
            .catch(() => form.showShareMessage('Shareable URL updated in address bar.'));
        } else {
          form.showShareMessage('Shareable URL updated in address bar.');
        }
      },
      onSaveScenario: (name) => {
        state.input = syncGroupedInput(state.input, state.inputMode);
        scenarios = upsertSavedScenario(scenarios, name, state);
        persistSavedScenarios(scenarios, window.localStorage);
        form.render();
        form.showSaveStatus(`Saved "${name}".`);
      },
      onLoadScenario: (id) => {
        const found = scenarios.find((s) => s.id === id);
        if (!found) return;
        state = cloneAppState(found.state);
        persist();
        form.render();
        form.showSaveStatus(`Loaded "${found.name}". Click Run simulation to update results.`);
      },
      onDeleteScenario: (id) => {
        const found = scenarios.find((s) => s.id === id);
        scenarios = deleteSavedScenario(scenarios, id);
        persistSavedScenarios(scenarios, window.localStorage);
        form.render();
        if (found) {
          form.showSaveStatus(`Deleted "${found.name}".`);
        }
      },
      onExportJson: (name) => {
        state.input = syncGroupedInput(state.input, state.inputMode);
        const json = serializeScenarioFile(state, name || undefined);
        const blob = new Blob([json], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        const dateTag = new Date().toISOString().slice(0, 10);
        a.href = url;
        a.download = `${slugifyFilename(name || 'kbpp-inputs')}-${dateTag}.json`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        URL.revokeObjectURL(url);
        form.showSaveStatus('Exported JSON file.');
      },
      onImportJson: (text) => {
        const parsed = parseScenarioFile(text);
        if (!parsed) {
          form.showSaveStatus('Invalid scenario JSON file.', true);
          return;
        }
        state = cloneAppState(parsed.state);
        persist();
        form.render();
        form.showSaveStatus(
          parsed.name
            ? `Imported "${parsed.name}". Click Run simulation to update results.`
            : 'Imported inputs from JSON. Click Run simulation to update results.',
        );
      },
    },
  );

  form.render();
}

init();
