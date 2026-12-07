import './styles.css';
import { analyze } from './analysis.ts';
import { simulate } from './simulate.ts';
import { destroyAllCharts } from './ui/charts.ts';
import { createForm } from './ui/form.ts';
import { cancelPendingResults, renderResults } from './ui/results.ts';
import { encodeState, loadInitialState, saveState, type AppState } from './ui/state.ts';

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

  const persist = (): void => {
    saveState(state, window.localStorage);
  };

  const form = createForm(
    formRoot,
    () => state,
    (next) => {
      state = next;
    },
    {
      onChange: () => {
        persist();
      },
      onRun: () => {
        if (!form.validateAll()) return;
        persist();

        form.setRunning(true);
        emptyState.hidden = true;
        runningText.textContent = `Running ${state.settings.iterations.toLocaleString('en-US')} simulated years…`;
        runningBanner.hidden = false;

        // Yield to browser paint before running synchronous simulation.
        window.setTimeout(() => {
          try {
            const sim = simulate(state.input, state.settings, state.pricing);
            const analysis = analyze(sim);
            renderResults(resultsRoot, state.input, state.settings, state.pricing, sim, analysis);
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
    },
  );

  form.render();
}

init();
