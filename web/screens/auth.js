import { apiRequest } from '../data/api.js';
import { escapeHtml } from '../data/format.js';
import { getLang, setLang, t } from '../locales/index.js';

export function renderAuthScreen(container, { ownerConfigured, onAuthenticated, onLangChange }) {
  function draw(errorMsg = '') {
    const isSetup = !ownerConfigured;
    container.innerHTML = `
      <div class="auth-shell">
        <div class="auth-hero">
          <div class="brand-mark-lg"><img src="/assets/logo-icon.png" alt="KrishiSense logo" class="brand-logo-lg-img"></div>
          <h1 class="heading-2xl">${escapeHtml(t('appName'))}</h1>
          <p>${escapeHtml(t('appTagline'))}</p>
          <p class="meta-text">${escapeHtml(isSetup ? t('auth.setupNotice') : t('auth.privateNotice'))}</p>
        </div>

        <div class="card">
          <div class="field-group">
            <label class="field-label" for="auth-lang-select">${escapeHtml(t('auth.language'))}</label>
            <select id="auth-lang-select" class="select">
              <option value="en" ${getLang() === 'en' ? 'selected' : ''}>English</option>
              <option value="mr" ${getLang() === 'mr' ? 'selected' : ''}>मराठी</option>
              <option value="hi" ${getLang() === 'hi' ? 'selected' : ''}>हिन्दी</option>
            </select>
          </div>

          <h2 class="heading-lg">${escapeHtml(isSetup ? t('auth.initialSetup') : t('auth.signIn'))}</h2>

          ${errorMsg ? `<div class="banner banner--error" role="alert">${escapeHtml(errorMsg)}</div>` : ''}

          <form id="auth-form" class="form-stack" novalidate>
            ${isSetup ? `
              <div class="field-group">
                <label class="field-label" for="auth-name">${escapeHtml(t('auth.fullName'))}</label>
                <input id="auth-name" name="owner_name" class="input" type="text" autocomplete="name" required>
              </div>
              <div class="field-group">
                <label class="field-label" for="auth-farm">${escapeHtml(t('auth.farmName'))}</label>
                <input id="auth-farm" name="farm_name" class="input" type="text">
              </div>
            ` : ''}

            <div class="field-group">
              <label class="field-label" for="auth-email">${escapeHtml(t('auth.email'))}</label>
              <input id="auth-email" name="email" class="input" type="email" inputmode="email" autocomplete="email" required>
            </div>

            <div class="field-group">
              <label class="field-label" for="auth-password">${escapeHtml(t('auth.password'))}</label>
              <input id="auth-password" name="password" class="input" type="password" autocomplete="${isSetup ? 'new-password' : 'current-password'}" minlength="8" required>
              ${isSetup ? `<span class="field-help">Minimum 8 characters. Keep this password safe.</span>` : ''}
            </div>

            <button type="submit" class="btn btn-primary btn-block" id="auth-submit">
              ${escapeHtml(isSetup ? t('common.save') : t('auth.signIn'))}
            </button>
          </form>
        </div>
      </div>
    `;

    container.querySelector('#auth-lang-select').addEventListener('change', (e) => {
      setLang(e.target.value);
      onLangChange(e.target.value);
      draw(errorMsg);
    });

    container.querySelector('#auth-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const btn = container.querySelector('#auth-submit');
      btn.disabled = true;
      const form = new FormData(e.target);
      try {
        if (isSetup) {
          await apiRequest('/auth/setup-owner', {
            method: 'POST',
            body: {
              owner_name: String(form.get('owner_name') || '').trim(),
              farm_name: String(form.get('farm_name') || '').trim() || null,
              email: String(form.get('email') || '').trim(),
              password: String(form.get('password') || ''),
              language: getLang(),
            },
          });
        } else {
          await apiRequest('/auth/login', {
            method: 'POST',
            body: {
              email: String(form.get('email') || '').trim(),
              password: String(form.get('password') || ''),
            },
          });
        }
        await onAuthenticated();
      } catch (err) {
        draw(err.message || 'Sign in failed.');
      }
    });
  }

  draw();
}
