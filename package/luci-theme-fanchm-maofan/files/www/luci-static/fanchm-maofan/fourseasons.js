/*
 * Openwrt_Four Seasons — theme controller & seasonal ambient engine.
 * Single source of truth for visual mode: html[data-fs-theme].
 * Compatible with the existing maofan light/dark controls and settings modal.
 */
(function() {
	'use strict';

	var MODES = ['light', 'dark', 'gold', 'spring', 'summer', 'autumn', 'winter'];
	var LABELS = {
		light: '浅色模式', dark: '深色模式', gold: '金边模式',
		spring: '春季主题', summer: '夏季主题', autumn: '秋季主题', winter: '冬季主题'
	};
	var STORAGE_KEY = 'fs-theme';
	var root = document.documentElement;

	function inList(v) {
		return MODES.indexOf(v) >= 0 ? v : 'light';
	}

	function systemDark() {
		return !!(window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches);
	}

	function readStored() {
		try {
			var v = localStorage.getItem(STORAGE_KEY);
			if (v === 'auto')
				return 'auto';
			if (inList(v) === v)
				return v;
			// Migrate a legacy maofan light/dark preference once.
			var legacy = localStorage.getItem('maofan-mode');
			if (legacy === 'dark' || legacy === 'light')
				return legacy;
		} catch (e) {}
		return 'auto';
	}

	function resolved(pref) {
		if (pref === 'auto')
			return systemDark() ? 'dark' : 'light';
		return inList(pref);
	}

	var pref = readStored();
	var current = resolved(pref);
	var canvas = null;
	var ctx = null;
	var particles = [];
	var rafId = 0;
	var lastTs = 0;
	var width = 0;
	var height = 0;
	var dpr = 1;
	var reduced = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
	var cardVarsTimer = 0;

	/* ------------------------------------------------------------------
	 * Randomised per-card decoration (snow pile, leaf position, petal tilt)
	 * ------------------------------------------------------------------ */
	function rand(min, max) {
		return min + Math.random() * (max - min);
	}

	function decorateCards() {
		var theme = current;
		var cards = document.querySelectorAll(
			'#maincontent .cbi-map, #maincontent .cbi-section, ' +
			'#maincontent .mf-dashboard .mf-card, #maincontent .mf-card, ' +
			'#maincontent .maf-card, #maincontent .maf-kpi, ' +
			'#maincontent .fcm-card, #maincontent .ikuai-card'
		);
		for (var i = 0; i < cards.length; i++) {
			var el = cards[i];
			if (theme === 'winter') {
				el.style.setProperty('--fs-snow-h', rand(10, 21).toFixed(1) + 'px');
				el.style.setProperty('--fs-snow-dur', rand(12, 26).toFixed(1) + 's');
				el.style.setProperty('--fs-snow-delay', (-rand(0, 14)).toFixed(1) + 's');
			} else if (theme === 'autumn') {
				el.style.setProperty('--fs-leaf-x', rand(66, 92).toFixed(1) + '%');
				el.style.setProperty('--fs-leaf-rot', rand(-45, 55).toFixed(1) + 'deg');
			} else if (theme === 'spring') {
				el.style.setProperty('--fs-deco-rot', rand(-35, 45).toFixed(1) + 'deg');
			} else {
				el.style.removeProperty('--fs-snow-h');
				el.style.removeProperty('--fs-snow-dur');
				el.style.removeProperty('--fs-snow-delay');
				el.style.removeProperty('--fs-leaf-x');
				el.style.removeProperty('--fs-leaf-rot');
				el.style.removeProperty('--fs-deco-rot');
			}
		}
	}

	function scheduleDecorate() {
		if (cardVarsTimer)
			clearTimeout(cardVarsTimer);
		cardVarsTimer = setTimeout(decorateCards, 60);
	}

	/* ------------------------------------------------------------------
	 * Canvas ambient particle engine
	 * ------------------------------------------------------------------ */
	var PALETTES = {
		spring: ['#f6b8c8', '#ffd9e3', '#bfe6c8', '#fff7e8'],
		summer: ['#7adbe8', '#b8f0f6', '#ffe58a', '#ffffff'],
		autumn: ['#d16032', '#e08d3c', '#b5422c', '#d8b25a', '#8b5734'],
		winter: ['#ffffff', '#e6f3ff', '#cbe4f8'],
		gold: ['#d9b66f', '#f0dca8', '#b8893c', '#fff4d2']
	};

	function targetCount(theme) {
		if (!PALETTES[theme])
			return 0;
		var base = { spring: 26, summer: 28, autumn: 22, winter: 46, gold: 20 }[theme];
		var scale = Math.min(1.4, Math.max(.45, width / 1440));
		return Math.max(8, Math.round(base * scale));
	}

	function makeParticle(theme, initial) {
		var p = {
			theme: theme,
			x: rand(0, width),
			y: initial ? rand(0, height) : (theme === 'summer' || theme === 'gold' ? height + 12 : -12),
			size: rand(2, 5),
			alpha: rand(.3, .85),
			vy: rand(.25, .85),
			vx: rand(-.22, .22),
			phase: rand(0, Math.PI * 2),
			spin: rand(-.02, .02),
			angle: rand(0, Math.PI * 2),
			color: PALETTES[theme][Math.floor(Math.random() * PALETTES[theme].length)]
		};
		if (theme === 'winter') {
			p.size = rand(1.4, 5.2);
			p.alpha = rand(.35, .95);
			p.vy = rand(.28, 1.25);
			p.vx = rand(-.35, .35);
		} else if (theme === 'autumn') {
			p.size = rand(4, 8.5);
			p.alpha = rand(.45, .9);
			p.vy = rand(.35, 1.05);
		} else if (theme === 'spring') {
			p.size = rand(3, 6.5);
			p.vy = rand(.22, .65);
		} else if (theme === 'summer') {
			p.size = rand(2, 6);
			p.vy = -rand(.25, .85);
			p.alpha = rand(.22, .62);
		} else if (theme === 'gold') {
			p.size = rand(1, 2.8);
			p.vy = -rand(.08, .32);
			p.alpha = rand(.25, .75);
		}
		return p;
	}

	function rebuildParticles() {
		particles = [];
		var n = targetCount(current);
		for (var i = 0; i < n; i++)
			particles.push(makeParticle(current, true));
	}

	function ensureCanvas() {
		if (!PALETTES[current] || reduced)
			return false;
		if (!canvas) {
			canvas = document.getElementById('fs-ambient');
			if (!canvas) {
				canvas = document.createElement('canvas');
				canvas.id = 'fs-ambient';
				canvas.setAttribute('aria-hidden', 'true');
				(document.body || root).appendChild(canvas);
			}
			ctx = canvas.getContext ? canvas.getContext('2d') : null;
		}
		if (!ctx)
			return false;
		dpr = Math.min(2, window.devicePixelRatio || 1);
		width = window.innerWidth || 1024;
		height = window.innerHeight || 768;
		canvas.width = Math.round(width * dpr);
		canvas.height = Math.round(height * dpr);
		canvas.style.width = width + 'px';
		canvas.style.height = height + 'px';
		ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
		return true;
	}

	function drawPetal(p) {
		ctx.save();
		ctx.translate(p.x, p.y);
		ctx.rotate(p.angle);
		ctx.globalAlpha = p.alpha;
		ctx.fillStyle = p.color;
		ctx.beginPath();
		ctx.ellipse(0, 0, p.size, p.size * .56, 0, 0, Math.PI * 2);
		ctx.fill();
		ctx.restore();
	}

	function drawLeaf(p) {
		var s = p.size;
		ctx.save();
		ctx.translate(p.x, p.y);
		ctx.rotate(p.angle);
		ctx.globalAlpha = p.alpha;
		ctx.fillStyle = p.color;
		ctx.beginPath();
		ctx.moveTo(0, -s);
		ctx.lineTo(s * .36, -s * .38);
		ctx.lineTo(s * .95, -s * .18);
		ctx.lineTo(s * .44, s * .22);
		ctx.lineTo(s * .28, s * .86);
		ctx.lineTo(0, s * .46);
		ctx.lineTo(-s * .28, s * .86);
		ctx.lineTo(-s * .44, s * .22);
		ctx.lineTo(-s * .95, -s * .18);
		ctx.lineTo(-s * .36, -s * .38);
		ctx.closePath();
		ctx.fill();
		ctx.restore();
	}

	function drawBubble(p) {
		ctx.save();
		ctx.globalAlpha = p.alpha;
		ctx.strokeStyle = p.color;
		ctx.lineWidth = 1;
		ctx.beginPath();
		ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
		ctx.stroke();
		ctx.fillStyle = 'rgba(255,255,255,.5)';
		ctx.beginPath();
		ctx.arc(p.x - p.size * .3, p.y - p.size * .3, Math.max(.7, p.size * .24), 0, Math.PI * 2);
		ctx.fill();
		ctx.restore();
	}

	function drawSnow(p) {
		ctx.save();
		ctx.globalAlpha = p.alpha;
		ctx.fillStyle = p.color;
		if (p.size < 2.8) {
			ctx.beginPath();
			ctx.arc(p.x, p.y, p.size * .6, 0, Math.PI * 2);
			ctx.fill();
		} else {
			ctx.translate(p.x, p.y);
			ctx.rotate(p.angle);
			ctx.strokeStyle = p.color;
			ctx.lineWidth = .85;
			for (var k = 0; k < 3; k++) {
				ctx.rotate(Math.PI / 3);
				ctx.beginPath();
				ctx.moveTo(-p.size, 0);
				ctx.lineTo(p.size, 0);
				ctx.stroke();
			}
		}
		ctx.restore();
	}

	function drawMote(p) {
		ctx.save();
		ctx.globalAlpha = p.alpha * (.65 + .35 * Math.sin(p.phase));
		ctx.fillStyle = p.color;
		ctx.beginPath();
		ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
		ctx.fill();
		ctx.restore();
	}

	function step(ts) {
		rafId = 0;
		if (!ctx || reduced || document.hidden)
			return;
		var dt = lastTs ? Math.min(2.5, (ts - lastTs) / 16.67) : 1;
		lastTs = ts;
		ctx.clearRect(0, 0, width, height);
		for (var i = 0; i < particles.length; i++) {
			var p = particles[i];
			p.phase += .035 * dt;
			p.angle += p.spin * dt;
			if (p.theme === 'summer') {
				p.x += (p.vx + Math.sin(p.phase) * .35) * dt;
				p.y += p.vy * dt;
				if (p.y < -14) {
					p.y = height + 12;
					p.x = rand(0, width);
				}
			} else if (p.theme === 'gold') {
				p.x += (p.vx + Math.sin(p.phase) * .18) * dt;
				p.y += p.vy * dt;
				if (p.y < -12) {
					p.y = height + 10;
					p.x = rand(0, width);
				}
			} else {
				var sway = Math.sin(p.phase) * (p.theme === 'winter' ? .45 : .7);
				p.x += (p.vx + sway) * dt;
				p.y += p.vy * dt;
				if (p.y > height + 16) {
					p.y = -14;
					p.x = rand(0, width);
				}
			}
			if (p.x < -20) p.x = width + 16;
			if (p.x > width + 20) p.x = -16;

			if (p.theme === 'spring') drawPetal(p);
			else if (p.theme === 'autumn') drawLeaf(p);
			else if (p.theme === 'summer') drawBubble(p);
			else if (p.theme === 'winter') drawSnow(p);
			else drawMote(p);
		}
		rafId = requestAnimationFrame(step);
	}

	function startEngine() {
		stopEngine();
		if (!ensureCanvas())
			return;
		rebuildParticles();
		if (particles.length)
			rafId = requestAnimationFrame(step);
	}

	function stopEngine() {
		if (rafId)
			cancelAnimationFrame(rafId);
		rafId = 0;
		lastTs = 0;
		particles = [];
		if (ctx)
			ctx.clearRect(0, 0, width, height);
	}

	/* ------------------------------------------------------------------
	 * Theme switcher UI (render + event binding + state maintenance)
	 * ------------------------------------------------------------------ */
	var switchers = [];

	function syncSwitchers() {
		for (var i = 0; i < switchers.length; i++) {
			var sw = switchers[i];
			if (sw.trigger) {
				sw.trigger.setAttribute('aria-expanded', String(sw.panel.classList.contains('is-open')));
				sw.trigger.title = LABELS[current] + ' · 切换界面 / 四季主题';
			}
			var opts = sw.panel.querySelectorAll('[data-fs-choice]');
			for (var j = 0; j < opts.length; j++) {
				var active = opts[j].getAttribute('data-fs-choice') === (pref === 'auto' ? 'auto' : current);
				opts[j].classList.toggle('is-active', active);
				opts[j].setAttribute('aria-pressed', String(active));
			}
		}
		// Keep legacy light/dark quick buttons in sync.
		var groups = document.querySelectorAll('#mf-theme-toggle, #mf-login-mode');
		for (var g = 0; g < groups.length; g++) {
			var l = groups[g].querySelector('[data-mode="light"]');
			var d = groups[g].querySelector('[data-mode="dark"]');
			if (l) {
				l.classList.toggle('is-active', current === 'light');
				l.setAttribute('aria-pressed', String(current === 'light'));
			}
			if (d) {
				d.classList.toggle('is-active', current === 'dark');
				d.setAttribute('aria-pressed', String(current === 'dark'));
			}
			groups[g].title = LABELS[current] + (pref === 'auto' ? '（跟随系统）' : '');
		}
	}

	function closeAllPanels(except) {
		for (var i = 0; i < switchers.length; i++) {
			if (switchers[i].panel !== except)
				switchers[i].panel.classList.remove('is-open');
		}
		syncSwitchers();
	}

	function makeIcon() {
		var ns = 'http://www.w3.org/2000/svg';
		var svg = document.createElementNS(ns, 'svg');
		svg.setAttribute('viewBox', '0 0 24 24');
		svg.setAttribute('aria-hidden', 'true');
		var p = document.createElementNS(ns, 'path');
		p.setAttribute('d', 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zm0 3v3m0 9v3M3 12h3m9 0h3M5.6 5.6l2.1 2.1m8.6 8.6 2.1 2.1M18.4 5.6l-2.1 2.1m-8.6 8.6-2.1 2.1');
		svg.appendChild(p);
		return svg;
	}

	function buildSwitcher(host) {
		if (!host || host.querySelector('[data-fs-switcher]'))
			return;
		var wrap = document.createElement('div');
		wrap.className = 'fs-switcher';
		wrap.setAttribute('data-fs-switcher', '1');

		var trigger = document.createElement('button');
		trigger.type = 'button';
		trigger.className = 'fs-trigger';
		trigger.setAttribute('aria-label', '界面与四季主题');
		trigger.setAttribute('aria-expanded', 'false');
		trigger.appendChild(makeIcon());

		var panel = document.createElement('div');
		panel.className = 'fs-panel';
		panel.setAttribute('role', 'group');
		panel.setAttribute('aria-label', '界面与四季主题选择');

		var title = document.createElement('div');
		title.className = 'fs-panel-title';
		title.textContent = 'OP 四季主题';
		panel.appendChild(title);

		var groups = [
			{ label: '界面模式', items: ['light', 'dark', 'gold'] },
			{ label: '四季主题', items: ['spring', 'summer', 'autumn', 'winter'] }
		];
		for (var g = 0; g < groups.length; g++) {
			var gl = document.createElement('div');
			gl.className = 'fs-group-label';
			gl.textContent = groups[g].label;
			panel.appendChild(gl);
			var grid = document.createElement('div');
			grid.className = 'fs-grid';
			for (var k = 0; k < groups[g].items.length; k++) {
				var mode = groups[g].items[k];
				var btn = document.createElement('button');
				btn.type = 'button';
				btn.className = 'fs-option';
				btn.setAttribute('data-fs-choice', mode);
				var sw = document.createElement('span');
				sw.className = 'fs-swatch ' + mode;
				var label = document.createElement('span');
				label.textContent = LABELS[mode];
				btn.appendChild(sw);
				btn.appendChild(label);
				grid.appendChild(btn);
			}
			panel.appendChild(grid);
		}

		var foot = document.createElement('div');
		foot.className = 'fs-panel-foot';
		foot.textContent = '选择后自动记住；粒子效果随季节变化，尊重系统「减少动态效果」设置。';
		panel.appendChild(foot);

		wrap.appendChild(trigger);
		wrap.appendChild(panel);
		host.appendChild(wrap);
		switchers.push({ trigger: trigger, panel: panel });

		trigger.addEventListener('click', function(ev) {
			ev.stopPropagation();
			var willOpen = !panel.classList.contains('is-open');
			closeAllPanels(panel);
			panel.classList.toggle('is-open', willOpen);
			syncSwitchers();
		});

		panel.addEventListener('click', function(ev) {
			var btn = ev.target.closest('[data-fs-choice]');
			if (!btn)
				return;
			ev.stopPropagation();
			apply(btn.getAttribute('data-fs-choice'));
			closeAllPanels(null);
		});
	}

	function mountSwitchers() {
		var foot = document.querySelector('.mf-foot-actions');
		if (foot)
			buildSwitcher(foot);
		var loginHead = document.querySelector('.mf-login-head');
		if (loginHead) {
			var slot = document.createElement('div');
			slot.className = 'fs-login-slot';
			loginHead.appendChild(slot);
			buildSwitcher(slot);
		}
		syncSwitchers();
	}

	/* ------------------------------------------------------------------
	 * Public state controller — single entry point for every mode change
	 * ------------------------------------------------------------------ */
	function apply(next) {
		var want = (next === 'auto') ? 'auto' : inList(next);
		pref = want;
		current = resolved(want);
		root.setAttribute('data-fs-theme', current);
		root.setAttribute('data-fs-mode', want);
		root.setAttribute('data-darkmode', String(current === 'dark' ? 'true' : 'false'));
		root.setAttribute('data-theme-mode', want === 'auto' ? 'auto' : current);
		try {
			if (want === 'auto')
				localStorage.removeItem(STORAGE_KEY);
			else
				localStorage.setItem(STORAGE_KEY, want);
			if (current === 'dark')
				localStorage.setItem('maofan-mode', 'dark');
			else if (want === 'auto')
				localStorage.removeItem('maofan-mode');
			else
				localStorage.setItem('maofan-mode', 'light');
		} catch (e) {}
		syncSwitchers();
		scheduleDecorate();
		if (reduced || !PALETTES[current])
			stopEngine();
		else
			startEngine();
	}

	function interceptLegacyToggle() {
		var groups = document.querySelectorAll('#mf-theme-toggle, #mf-login-mode');
		for (var i = 0; i < groups.length; i++) {
			(function(group) {
				if (group.getAttribute('data-fs-bound'))
					return;
				group.setAttribute('data-fs-bound', '1');
				group.addEventListener('click', function(ev) {
					var btn = ev.target.closest('[data-mode]');
					var wantDark = btn
						? btn.getAttribute('data-mode') === 'dark'
						: root.getAttribute('data-darkmode') !== 'true';
					// Stop legacy toggle handlers so this controller stays the single source of truth.
					ev.stopImmediatePropagation();
					ev.preventDefault();
					apply(wantDark ? 'dark' : 'light');
				}, true);
			})(groups[i]);
		}
	}

	window.FourSeasons = {
		MODES: MODES,
		LABELS: LABELS,
		get: function() { return pref; },
		getResolved: function() { return current; },
		apply: apply,
		mount: mountSwitchers
	};

	// Boot
	apply(pref);
	interceptLegacyToggle();

	function bootUI() {
		if (document.readyState === 'loading') {
			document.addEventListener('DOMContentLoaded', bootUI, { once: true });
			return;
		}
		interceptLegacyToggle();
		mountSwitchers();
		scheduleDecorate();
	}
	bootUI();

	// React to system dark/light changes when in auto mode.
	if (window.matchMedia) {
		var mq = window.matchMedia('(prefers-color-scheme: dark)');
		var onSys = function() { if (pref === 'auto') apply('auto'); };
		if (mq.addEventListener) mq.addEventListener('change', onSys);
		else if (mq.addListener) mq.addListener(onSys);
	}

	// Keep state in sync across settings modal and other tabs.
	window.addEventListener('storage', function(ev) {
		if (ev.key === STORAGE_KEY || ev.key === 'maofan-mode')
			apply(readStored());
	});

	document.addEventListener('click', function(ev) {
		if (!ev.target.closest('[data-fs-switcher]'))
			closeAllPanels(null);
	});

	document.addEventListener('keydown', function(ev) {
		if (ev.key === 'Escape')
			closeAllPanels(null);
	});

	var resizeTimer = 0;
	window.addEventListener('resize', function() {
		if (resizeTimer) clearTimeout(resizeTimer);
		resizeTimer = setTimeout(function() {
			if (PALETTES[current] && !reduced)
				startEngine();
		}, 180);
	});

	document.addEventListener('visibilitychange', function() {
		if (document.hidden)
			stopEngine();
		else if (PALETTES[current] && !reduced)
			startEngine();
	});

	// LuCI renders main content asynchronously; keep decorations applied.
	if (window.MutationObserver) {
		var mo = new MutationObserver(function() {
			if (current === 'winter' || current === 'autumn' || current === 'spring')
				scheduleDecorate();
		});
		mo.observe(document.documentElement, { childList: true, subtree: true });
	}
})();
