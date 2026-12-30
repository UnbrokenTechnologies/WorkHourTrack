import { buildOriginPatterns } from './domain-utils';

interface UiState {
  profileToken: string;
  paired: boolean;
  monitoringState: string;
  websiteScopeEnabled: boolean;
  permittedHosts: string[];
  lastError: string | null;
}

const badgeEl = document.getElementById('stateBadge')!;
const profileEl = document.getElementById('profileInfo')!;
const errorEl = document.getElementById('errorBox')!;
const hostListEl = document.getElementById('hostList')!;
const pairBtn = document.getElementById('pairBtn') as HTMLButtonElement;
const disconnectBtn = document.getElementById('disconnectBtn') as HTMLButtonElement;
const grantBtn = document.getElementById('grantBtn') as HTMLButtonElement;

let currentHosts: string[] = [];

function render(state: UiState) {
  currentHosts = state.permittedHosts ?? [];
  badgeEl.textContent =
    state.monitoringState === 'unavailable'
      ? 'Website tracking unavailable'
      : state.paired
        ? `Paired · ${state.monitoringState}`
        : `Not paired · ${state.monitoringState}`;
  badgeEl.className = `badge ${state.monitoringState === 'active' ? 'active' : 'paused'}`;
  profileEl.textContent = `Profile ID: ${state.profileToken ? state.profileToken.slice(0, 14) + '…' : '—'}`;
  errorEl.textContent = state.lastError ?? '';

  hostListEl.innerHTML = '';
  if (currentHosts.length === 0) {
    const li = document.createElement('li');
    li.textContent = 'No approved work hosts active';
    hostListEl.appendChild(li);
  } else {
    for (const h of currentHosts) {
      const li = document.createElement('li');
      li.textContent = h;
      hostListEl.appendChild(li);
    }
  }
}

chrome.runtime.sendMessage({ action: 'get_status' }, (res: UiState) => {
  if (res) render(res);
});

pairBtn.addEventListener('click', () => {
  chrome.runtime.sendMessage({ action: 'pair' }, (res: UiState) => {
    if (res) render(res);
  });
});

disconnectBtn.addEventListener('click', () => {
  chrome.runtime.sendMessage({ action: 'disconnect' }, (res: UiState) => {
    if (res) render(res);
  });
});

// Optional host permissions requested strictly from user gesture for approved work origins only
grantBtn.addEventListener('click', async () => {
  const origins = buildOriginPatterns(currentHosts);
  if (origins.length === 0) {
    errorEl.textContent = 'Pair with the desktop app first to receive approved work hosts.';
    return;
  }
  const granted = await chrome.permissions.request({ origins });
  errorEl.textContent = granted
    ? 'Approved work host permissions granted.'
    : 'Host permissions denied; website tracking remains unavailable without blocking attendance.';
});
