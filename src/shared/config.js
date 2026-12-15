/*
 * Inflex — service configuration
 * ------------------------------------------------------------------
 * Email grade alerts need two things that belong to YOU:
 *   1. A Google OAuth client ID (Google Cloud Console → Credentials →
 *      "Web application", redirect URI https://<extension-id>.chromiumapp.org/)
 *   2. Your deployed notifier worker (see cloudflare-worker/, `wrangler deploy`)
 *
 * Leave either blank and Inflex hides the sign-in button and shows
 * "Email alerts not set up" instead — everything else keeps working.
 */
(function (g) {
    g.INFLEX_CONFIG = Object.freeze({
        OAUTH_CLIENT_ID: '',
        NOTIFIER_URL: '',
        // Page shown after someone removes Inflex. Host docs/goodbye.html
        // (GitHub → Settings → Pages → branch main, folder /docs).
        UNINSTALL_URL: 'https://sachal2508.github.io/Inflex/goodbye.html',
        FEEDBACK_URL: 'https://github.com/Sachal2508/Inflex/issues/new'
    });
})(globalThis);
