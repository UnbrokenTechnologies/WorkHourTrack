import { computeChallengeHmacHex, extractApprovedHostname } from './domain-utils';

const NATIVE_HOST_NAME = 'com.workhourtrack.native_bridge';

interface ExtensionState {
  profileToken: string;
  paired: boolean;
  monitoringState: 'active' | 'paused' | 'stopped' | 'unavailable';
  websiteScopeEnabled: boolean;
  sessionId: string | null;
  permittedHosts: string[];
  lastError: string | null;
}

const DEFAULT_STATE: ExtensionState = {
  profileToken: '',
  paired: false,
  monitoringState: 'unavailable',
  websiteScopeEnabled: false,
  sessionId: null,
  permittedHosts: [],
  lastError: null,
};

async function getOrCreateProfileToken(): Promise<string> {
  const stored = await chrome.storage.local.get(['profileToken']);
  if (typeof stored.profileToken === 'string' && stored.profileToken.length >= 16) {
    return stored.profileToken;
  }
  const token = `prof_${crypto.randomUUID().replaceAll('-', '')}`;
  await chrome.storage.local.set({ profileToken: token });
  return token;
}

async function sendNative<T = Record<string, unknown>>(payload: Record<string, unknown>): Promise<T | null> {
  try {
    return (await chrome.runtime.sendNativeMessage(NATIVE_HOST_NAME, payload)) as T;
  } catch {
    return null;
  }
}

async function refreshBridgeStatus(): Promise<ExtensionState> {
  const profileToken = await getOrCreateProfileToken();
  const reply = await sendNative<{
    ok?: boolean;
    paired?: boolean;
    monitoring_state?: ExtensionState['monitoringState'];
    website_scope_enabled?: boolean;
    session_id?: string | null;
    permitted_hosts?: string[];
    error?: string;
  }>({
    type: 'status_query',
    request_id: crypto.randomUUID(),
    profile_token: profileToken,
    sent_at: new Date().toISOString(),
  });

  if (!reply) {
    const unavailable: ExtensionState = {
      ...DEFAULT_STATE,
      profileToken,
      monitoringState: 'unavailable',
      lastError: 'Website tracking unavailable (desktop app or native host not reachable).',
    };
    await chrome.storage.local.set({ extState: unavailable });
    return unavailable;
  }

  const next: ExtensionState = {
    profileToken,
    paired: Boolean(reply.paired),
    monitoringState: reply.monitoring_state ?? 'stopped',
    websiteScopeEnabled: Boolean(reply.website_scope_enabled),
    sessionId: reply.session_id ?? null,
    permittedHosts: Array.isArray(reply.permitted_hosts) ? reply.permitted_hosts : [],
    lastError: reply.error ?? null,
  };
  await chrome.storage.local.set({ extState: next });
  return next;
}

async function pairWithDesktop(): Promise<ExtensionState> {
  const profileToken = await getOrCreateProfileToken();
  const browser = navigator.userAgent.includes('Edg/') ? 'edge' : 'chrome';

  const chalResp = await sendNative<{ ok?: boolean; challenge?: string; error?: string }>({
    type: 'pairing_challenge_request',
    request_id: crypto.randomUUID(),
    browser,
    profile_token: profileToken,
    sent_at: new Date().toISOString(),
  });

  if (!chalResp?.ok || !chalResp.challenge) {
    return refreshBridgeStatus();
  }

  const hmac = await computeChallengeHmacHex(profileToken, chalResp.challenge);
  await sendNative({
    type: 'pairing_complete_request',
    request_id: crypto.randomUUID(),
    profile_token: profileToken,
    challenge: chalResp.challenge,
    challenge_hmac: hmac,
    sent_at: new Date().toISOString(),
  });

  return refreshBridgeStatus();
}

async function disconnectFromDesktop(): Promise<ExtensionState> {
  const profileToken = await getOrCreateProfileToken();
  await sendNative({
    type: 'disconnect',
    request_id: crypto.randomUUID(),
    profile_token: profileToken,
    sent_at: new Date().toISOString(),
  });
  return refreshBridgeStatus();
}

async function reportFocusedTab() {
  const state = await refreshBridgeStatus();
  if (!state.paired || state.monitoringState !== 'active' || !state.websiteScopeEnabled || !state.sessionId) {
    return;
  }

  const win = await chrome.windows.getLastFocused({ populate: false }).catch(() => null);
  const isFocused = Boolean(win?.focused) && !Boolean(win?.incognito);
  if (!isFocused) {
    await sendNative({
      type: 'domain_activity',
      request_id: crypto.randomUUID(),
      profile_token: state.profileToken,
      session_id: state.sessionId,
      hostname: null,
      is_browser_focused: false,
      is_incognito: false,
      observed_at: new Date().toISOString(),
    });
    return;
  }

  const [activeTab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  if (!activeTab || activeTab.incognito) {
    return;
  }

  const hostname = extractApprovedHostname(activeTab.url, state.permittedHosts);
  await sendNative({
    type: 'domain_activity',
    request_id: crypto.randomUUID(),
    profile_token: state.profileToken,
    session_id: state.sessionId,
    hostname,
    is_browser_focused: true,
    is_incognito: false,
    observed_at: new Date().toISOString(),
  });
}

chrome.tabs.onActivated.addListener(() => {
  void reportFocusedTab();
});

chrome.tabs.onUpdated.addListener((_tabId, changeInfo, tab) => {
  if (tab.active && changeInfo.status === 'complete') {
    void reportFocusedTab();
  }
});

chrome.windows.onFocusChanged.addListener(() => {
  void reportFocusedTab();
});

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.action === 'get_status') {
    void refreshBridgeStatus().then(sendResponse);
    return true;
  }
  if (message?.action === 'pair') {
    void pairWithDesktop().then(sendResponse);
    return true;
  }
  if (message?.action === 'disconnect') {
    void disconnectFromDesktop().then(sendResponse);
    return true;
  }
  return false;
});
