(function () {
    const key = 'lgs_privacy_v1';
    let preference = null;
    try {
        const saved = JSON.parse(localStorage.getItem(key));
        if (saved?.version === 1 && Date.now() - saved.at < 180 * 86400000) preference = saved;
    } catch { /* Browsing remains possible when storage is disabled. */ }
    window.app = window.app || {};
    window.app.googleVerificationAllowed = () => preference?.google === true;
    window.app.loadGoogleVerification = async () => {
        if (!window.app.googleVerificationAllowed() || document.getElementById('google-verification-script')) return;
        const config = await window.app.apiRequest('/api/configurazione-pubblica');
        if (!config.recaptchaSiteKey) throw new Error('Verifica anti-robot non configurata.');
        window.RECAPTCHA_SITE_KEY = config.recaptchaSiteKey;
        const script = document.createElement('script');
        script.id = 'google-verification-script';
        script.src = 'https://www.google.com/recaptcha/api.js?onload=onRecaptchaReady&render=explicit';
        script.async = true;
        script.onerror = () => {
            script.remove();
            window.app.mostraNotifica?.('Verifica Google non raggiungibile. Riprova.', 'warning');
        };
        document.head.appendChild(script);
    };
    function start() {
        const banner = document.getElementById('cookie-notice');
        const show = () => { banner.hidden = false; };
        const save = google => {
            const revoke = preference?.google && !google;
            preference = { version: 1, at: Date.now(), google };
            try { localStorage.setItem(key, JSON.stringify(preference)); } catch { /* session-only preference */ }
            banner.hidden = true;
            if (revoke) window.location.reload();
            else {
                window.app.recaptchaLoading = null;
                window.app.renderizzaRecaptchaVisibili?.();
            }
        };
        document.getElementById('cookie-essential').addEventListener('click', () => save(false));
        document.getElementById('cookie-google').addEventListener('click', () => save(true));
        document.getElementById('cookie-settings').addEventListener('click', show);
        window.app.openCookieSettings = show;
        if (!preference) show();
    }
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true });
    else start();
})();
