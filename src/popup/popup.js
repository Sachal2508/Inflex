document.addEventListener('DOMContentLoaded', () => {
    // ── Theme, design switch and quick links ─────────────────────────────
    const root = document.documentElement;
    const logo = document.getElementById('popup-logo');
    const themeBtns = Array.from(document.querySelectorAll('.seg [data-theme]'));
    const uiSwitch = document.getElementById('uiSwitch');
    const feedbackLink = document.getElementById('feedbackLink');
    const cfg = window.INFLEX_CONFIG || {};
    if (feedbackLink && cfg.FEEDBACK_URL) feedbackLink.href = cfg.FEEDBACK_URL;

    function paintTheme(theme) {
        const dark = theme === 'dark';
        root.classList.toggle('dark', dark);
        if (logo) logo.src = dark ? '/assets/icons/inflex-logo-dark.svg' : '/assets/icons/inflex-logo-light.svg';
        themeBtns.forEach(b => b.setAttribute('aria-pressed', String(b.dataset.theme === theme)));
    }
    function paintUi(on) {
        if (uiSwitch) uiSwitch.setAttribute('aria-checked', String(on));
    }
    try {
        chrome.storage.sync.get(['ffTheme', 'flexUiEnabled'], (res) => {
            const theme = res && res.ffTheme === 'dark' ? 'dark' : (res && res.ffTheme === 'light' ? 'light'
                : (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'));
            paintTheme(theme);
            paintUi(!(res && res.flexUiEnabled === false));
        });
    } catch (e) { paintTheme('light'); }
    themeBtns.forEach(btn => btn.addEventListener('click', () => {
        const theme = btn.dataset.theme;
        paintTheme(theme);
        try { chrome.storage.sync.set({ ffTheme: theme }); } catch (e) {}
    }));
    if (uiSwitch) uiSwitch.addEventListener('click', () => {
        const on = uiSwitch.getAttribute('aria-checked') !== 'true';
        paintUi(on);
        try { chrome.storage.sync.set({ flexUiEnabled: on }); } catch (e) {}
    });
    document.querySelectorAll('[data-open]').forEach(btn => btn.addEventListener('click', () => {
        const url = 'https://flexstudent.nu.edu.pk' + btn.dataset.open;
        try {
            chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
                const t = tabs && tabs[0];
                if (t && t.url && t.url.startsWith('https://flexstudent.nu.edu.pk/')) chrome.tabs.update(t.id, { url });
                else chrome.tabs.create({ url });
                window.close();
            });
        } catch (e) { window.open(url, '_blank'); }
    }));

    const versionDisplay = document.getElementById('versionDisplay');
    if (versionDisplay) {
        const manifest = chrome.runtime.getManifest();
        versionDisplay.textContent = `v${manifest.version}`;
    }
    const loginSection = document.getElementById('loginSection');
    const loggedInSection = document.getElementById('loggedInSection');
    const loginBtn = document.getElementById('loginBtn');
    const logoutBtn = document.getElementById('logoutBtn');
    const userEmailDisplay = document.getElementById('userEmailDisplay');

    function resetLoginBtn() {
        if (!loginBtn) return;
        loginBtn.disabled = false;
        loginBtn.textContent = 'Sign in with Google';
        loginBtn.style.backgroundColor = '';
    }

    function updateLoginUI(email) {
        if (email) {
            loginSection.style.display = 'none';
            loggedInSection.style.display = 'flex';
            userEmailDisplay.textContent = email;
        } else {
            resetLoginBtn();
            loginSection.style.display = 'flex';
            loggedInSection.style.display = 'none';
            userEmailDisplay.textContent = '';
        }
    }



    // Check if user is logged in
    chrome.storage.local.get(['userEmail'], (result) => {
        if (EMAIL_ALERTS_READY && result.userEmail) {
            updateLoginUI(result.userEmail);
        }
    });

    // Login button logic
    const CFG = window.INFLEX_CONFIG || {};
    const OAUTH_CLIENT_ID = CFG.OAUTH_CLIENT_ID || '';
    const NOTIFIER_URL = String(CFG.NOTIFIER_URL || '').replace(/\/+$/, '');
    const EMAIL_ALERTS_READY = Boolean(OAUTH_CLIENT_ID && NOTIFIER_URL);
    const setupSection = document.getElementById('emailSetupSection');
    if (!EMAIL_ALERTS_READY) {
        if (loginSection) loginSection.style.display = 'none';
        if (loggedInSection) loggedInSection.style.display = 'none';
        if (setupSection) setupSection.style.display = 'flex';
    }

    loginBtn.addEventListener('click', () => {
        if (!EMAIL_ALERTS_READY) return;
        loginBtn.disabled = true;
        loginBtn.textContent = 'Opening Google sign-in…';
        
        const stateBytes = new Uint8Array(16);
        crypto.getRandomValues(stateBytes);
        const oauthState = Array.from(stateBytes, b => b.toString(16).padStart(2, '0')).join('');

        const redirectUri = `https://${chrome.runtime.id}.chromiumapp.org/`;
        const authUrl = 'https://accounts.google.com/o/oauth2/v2/auth' +
            `?client_id=${encodeURIComponent(OAUTH_CLIENT_ID)}` +
            `&redirect_uri=${encodeURIComponent(redirectUri)}` +
            `&response_type=code` +
            `&access_type=offline` +
            `&prompt=consent` +
            `&state=${encodeURIComponent(oauthState)}` +
            `&scope=${encodeURIComponent('https://www.googleapis.com/auth/userinfo.email')}`;
        
        chrome.identity.launchWebAuthFlow({ url: authUrl, interactive: true }, async (redirectUrl) => {
            if (chrome.runtime.lastError || !redirectUrl) {
                const errMsg = chrome.runtime.lastError ? chrome.runtime.lastError.message : 'Unknown error';
                console.error('Auth Error:', errMsg);
                
                loginBtn.textContent = 'Sign-in failed. Try again';
                loginBtn.style.backgroundColor = 'var(--danger-color)';
                setTimeout(() => {
                    resetLoginBtn();
                }, 3000);
                return;
            }

            try {
                // Parse the authorization code and validate state nonce
                const params = new URL(redirectUrl).searchParams;
                if (params.get('state') !== oauthState) {
                    throw new Error("OAuth state mismatch");
                }
                const code = params.get('code');
                if (!code) throw new Error("No authorization code returned");

                // Exchange the code for tokens via Cloudflare Worker
                const tokenResponse = await fetch(NOTIFIER_URL + '/api/auth', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        client_id: OAUTH_CLIENT_ID,
                        redirect_uri: redirectUri,
                        code: code
                    })
                });

                if (!tokenResponse.ok) {
                    const errTxt = await tokenResponse.text();
                    throw new Error("Worker token exchange failed: " + errTxt);
                }

                const tokenData = await tokenResponse.json();
                const accessToken = tokenData.access_token;
                const refreshToken = tokenData.refresh_token;
                const expiresIn = tokenData.expires_in || 3599;

                if (!accessToken) throw new Error("No access token returned from worker");

                // Fetch the user's email using the access token
                const userInfoResponse = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
                    headers: { 'Authorization': 'Bearer ' + accessToken }
                });
                
                const userInfo = await userInfoResponse.json();
                const userEmail = userInfo.email;
                if (!userEmail) throw new Error("Email not found");
                
                // Store token + expiry + refresh token so the background script can stay logged in
                chrome.storage.local.get(['ff_auth_epoch', 'refreshToken', 'userEmail'], (prev) => {
                    const savedRefresh = refreshToken || (prev && prev.userEmail === userEmail ? prev.refreshToken : undefined);
                    const payload = {
                        isLoggedIn: true,
                        userEmail: userEmail,
                        authToken: accessToken,
                        tokenExpiry: Date.now() + (expiresIn * 1000),
                        ff_auth_epoch: (Number(prev && prev.ff_auth_epoch) || 0) + 1
                    };
                    if (savedRefresh) payload.refreshToken = savedRefresh;
                    chrome.storage.local.set(payload, () => {
                        loginBtn.textContent = `✓ Signed in as ${userEmail}`;
                        loginBtn.style.backgroundColor = 'var(--success-color)';
                        loginBtn.disabled = true;
                        updateLoginUI(userEmail);
                    });
                });

            } catch (err) {
                console.error("Secure OAuth Error:", err);
                loginBtn.textContent = 'Sign-in failed. Try again';
                loginBtn.style.backgroundColor = 'var(--danger-color)';
                setTimeout(() => {
                    resetLoginBtn();
                }, 3000);
            }
        });
    });

    // Logout logic (delegated to background service worker to prevent refresh races and URL token leaks)
    logoutBtn.addEventListener('click', () => {
        logoutBtn.disabled = true;
        chrome.runtime.sendMessage({ action: 'LOGOUT_OAUTH' }, () => {
            if (chrome.runtime.lastError) {
                chrome.storage.local.remove(['userEmail', 'isLoggedIn', 'authToken', 'tokenExpiry', 'refreshToken', 'pending_email_queue', 'email_queue_start_time'], () => {
                    logoutBtn.disabled = false;
                    updateLoginUI(null);
                });
                return;
            }
            logoutBtn.disabled = false;
            updateLoginUI(null);
        });
    });



    // Replay Tutorial logic
    const replayBtn = document.getElementById('replayBtn');
    const replayNotice = document.getElementById('replayNotice');
    const replayNoticeText = document.getElementById('replayNoticeText');
    const replayNoticeBtn = document.getElementById('replayNoticeBtn');
    const replayNoticeClose = document.getElementById('replayNoticeClose');
    let cachedMarksUrl = null;

    chrome.storage.local.get(['ff_marks_url'], (res) => {
        if (res && typeof res.ff_marks_url === 'string' && res.ff_marks_url.startsWith('https://flexstudent.nu.edu.pk/')) {
            cachedMarksUrl = res.ff_marks_url;
        }
    });

    function showReplayNotice(message, { isWarn = false, showOpenMarks = false } = {}) {
        if (!replayNotice || !replayNoticeText) return;
        replayNoticeText.textContent = message;
        replayNotice.classList.toggle('is-warn', isWarn);
        replayNotice.style.display = 'flex';
        if (replayNoticeBtn) {
            replayNoticeBtn.textContent = cachedMarksUrl ? 'Open Flex Marks' : 'Open Flex Portal';
            replayNoticeBtn.style.display = showOpenMarks ? 'inline-block' : 'none';
        }
        if (replayBtn) {
            replayBtn.style.color = isWarn ? 'var(--danger-color)' : 'var(--accent-color)';
            setTimeout(() => { replayBtn.style.color = ''; }, 2000);
        }
    }

    if (replayNoticeClose && replayNotice) {
        replayNoticeClose.addEventListener('click', () => {
            replayNotice.style.display = 'none';
        });
    }

    if (replayNoticeBtn) {
        replayNoticeBtn.addEventListener('click', () => {
            chrome.tabs.create({ url: cachedMarksUrl || 'https://flexstudent.nu.edu.pk/' });
            window.close();
        });
    }

    if (replayBtn) {
        replayBtn.addEventListener('click', () => {
            if (replayNotice) replayNotice.style.display = 'none';
            chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
                if (!tabs || !tabs[0]) {
                    showReplayNotice('Open the Flex Marks page to replay the tutorial.', { isWarn: true, showOpenMarks: true });
                    return;
                }

                chrome.tabs.sendMessage(tabs[0].id, { action: 'REPLAY_TUTORIAL' })
                    .then((res) => {
                        if (res && res.ok) {
                            window.close();
                            return;
                        }
                        const reason = res?.reason || 'not_on_marks';
                        if (reason === 'not_logged_in') {
                            showReplayNotice('Please log in to Flex and open the Marks page to start the tutorial.', { isWarn: true });
                        } else if (reason === 'cloudflare') {
                            showReplayNotice('Complete the Flex security check and open the Marks page to start the tutorial.', { isWarn: true });
                        } else if (reason === 'ui_disabled') {
                            showReplayNotice('Inflex UI is turned off. Enable the Inflex toggle in the Flex top bar to replay the tutorial.', { isWarn: true });
                        } else if (reason === 'no_marks') {
                            showReplayNotice('No assessments are loaded in this semester yet. Open a semester with marks to start the tutorial.', { isWarn: true });
                        } else if (reason === 'marks_loading') {
                            showReplayNotice('Marks are still loading. Wait a moment and try again.');
                        } else {
                            showReplayNotice('Open the Flex Marks page to replay the tutorial.', { isWarn: true, showOpenMarks: true });
                        }
                    })
                    .catch(() => {
                        // Receiving end does not exist (e.g., not on flexstudent.nu.edu.pk or page needs refresh)
                        showReplayNotice('Open the Flex Marks page to replay the tutorial.', { isWarn: true, showOpenMarks: true });
                    });
            });
        });
    }
});
