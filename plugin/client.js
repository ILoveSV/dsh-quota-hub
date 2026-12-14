window.__ModuleLoader__.load({
  id: '@local/quota-hub',
  factory(require) {
    const React = require('react');
    const h = React.createElement;

    // 取数走同源路由（宿主半 @local/quota-hub 在 Node 侧带密钥并发查各家）：
    // GUI 同源页 CSP 为 connect-src 'self'，渲染层直连外域必被拦，密钥也不该进浏览器。
    const ROUTE = '/quota/summary';
    const REFRESH_MS = 300000;      // 5 分钟
    const FOCUS_MIN_AGE_MS = 60000; // 窗口聚焦超过 1 分钟才补一次
    const PANEL_LIMIT = 6;          // 展开面板最多渲染的通道数

    const store = { providers: [], counts: null, at: 0, status: 'idle', error: '', stale: false };
    const listeners = new Set();

    function publish() {
      for (const fn of listeners) {
        try { fn(); } catch (e) { /* 一个订阅者出错不影响其他 */ }
      }
    }

    let pending = null;
    function refresh(fresh) {
      if (pending) return pending;
      store.status = store.providers.length ? 'loading' : 'loading';
      publish();
      pending = window.fetch(ROUTE + (fresh ? '?fresh=1' : ''), {
        method: 'GET',
        credentials: 'same-origin',
        cache: 'no-store',
        headers: { accept: 'application/json' },
      }).then(function (res) {
        return res.json().catch(function () { return null; }).then(function (body) {
          if (!res.ok) throw new Error((body && body.error) || 'HTTP ' + res.status);
          return body || {};
        });
      }).then(function (body) {
        store.providers = Array.isArray(body.providers) ? body.providers : [];
        store.counts = body.counts || null;
        store.stale = Boolean(body.stale);
        store.status = store.providers.length ? 'ok' : 'unknown';
        store.error = body.error || '';
      }).catch(function (e) {
        store.status = 'error';
        store.error = (e && e.message) || String(e);
      }).then(function () {
        pending = null;
        store.at = Date.now();
        publish();
      });
      return pending;
    }

    function useQuota() {
      const [, bump] = React.useState(0);
      React.useEffect(function () {
        const fn = function () { bump(function (n) { return n + 1; }); };
        listeners.add(fn);
        if (store.status === 'idle') refresh();
        return function () { listeners.delete(fn); };
      }, []);
      return store;
    }

    function useToggle() {
      const [open, setOpen] = React.useState(false);
      return [open, function () { setOpen(function (v) { return !v; }); }];
    }

    function useHover() {
      const [hover, setHover] = React.useState(false);
      return [hover, {
        onMouseEnter: function () { setHover(true); },
        onMouseLeave: function () { setHover(false); },
      }];
    }

    const L = {
      zh: {
        title: '额度', badge: '额度总览', row: '各家权益额度', open: '展开额度明细', close: '收起',
        refresh: '刷新', refreshing: '查询中', loading: '查询中…', empty: '暂无数据',
        fail: '读取失败', nokey: '未配置密钥', noapi: '无公开接口', unknown: '字段未命中',
        updated: '更新于', headline: '额度', okUnit: '路就绪',
      },
      en: {
        title: 'Quota', badge: 'Quota overview', row: 'Provider quotas', open: 'Show quota detail', close: 'Collapse',
        refresh: 'Refresh', refreshing: 'Loading', loading: 'Loading…', empty: 'No data',
        fail: 'Load failed', nokey: 'No API key', noapi: 'No public API', unknown: 'Field not found',
        updated: 'Updated', headline: 'Quota', okUnit: 'ready',
      },
    };

    function statusText(p, t) {
      if (p.status === 'ok') return p.text || '—';
      if (p.status === 'nokey') return t.nokey;
      if (p.status === 'noapi') return t.noapi;
      if (p.status === 'error') return t.fail;
      return p.text || t.unknown;
    }

    function hint(p, t) {
      if (p.status === 'error') return t.fail + ': ' + (p.error || '') + (p.stale && p.prevText ? ' · ' + p.prevText : '');
      if (p.status === 'nokey') return t.nokey + ' (~/.dsh/secrets/<id>.key)';
      if (p.status === 'noapi') return p.note || t.noapi;
      if (p.stale && p.prevText) return p.prevText + ' · ' + stampText(p.prevAt);
      if (p.at) return t.updated + ' ' + stampText(p.at);
      return p.note || '';
    }

    function stampText(value) {
      if (!value) return '';
      try {
        const d = typeof value === 'number' ? new Date(value) : new Date(String(value));
        return isNaN(d.getTime()) ? '' : d.toLocaleTimeString();
      } catch (e) { return ''; }
    }

    function dotColor(status) {
      if (status === 'ok') return 'var(--dsw-alias-state-success-primary)';
      if (status === 'error' || status === 'nokey') return 'var(--dsw-alias-state-warn-primary)';
      return 'var(--dsw-alias-state-idle-primary)';
    }

    const shell = {
      display: 'inline-flex', flexDirection: 'column', gap: 4, maxWidth: '100%',
      fontFamily: 'inherit',
    };
    const pillBase = {
      display: 'inline-flex', alignItems: 'center', gap: 6, padding: '2px 8px',
      borderRadius: 999, border: '1px solid var(--dsw-alias-border-l1)',
      background: 'var(--dsw-alias-bg-layer-1)', color: 'var(--dsw-alias-label-secondary)',
      fontSize: 12, lineHeight: '18px', cursor: 'pointer', whiteSpace: 'nowrap',
      fontFamily: 'inherit', textAlign: 'left',
    };
    const dot = { width: 6, height: 6, borderRadius: 999, flex: '0 0 auto' };
    const strong = { color: 'var(--dsw-alias-label-primary)', fontWeight: 600, fontVariantNumeric: 'tabular-nums' };
    const panel = {
      display: 'flex', flexDirection: 'column', gap: 2, width: '100%', maxWidth: 560,
      maxHeight: 260, overflowY: 'auto', padding: 8, boxSizing: 'border-box',
      borderRadius: 10, border: '1px solid var(--dsw-alias-border-l1)',
      background: 'var(--dsw-alias-bg-layer-1)', fontSize: 12, lineHeight: '18px',
      color: 'var(--dsw-alias-label-secondary)',
    };
    const rowBase = {
      display: 'flex', alignItems: 'baseline', gap: 8, padding: '3px 4px', borderRadius: 6,
    };
    const rowLabel = { flex: '0 0 108px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' };
    const rowValue = { flex: '0 0 auto', minWidth: 92, textAlign: 'right' };
    const rowNote = { flex: '1 1 auto', color: 'var(--dsw-alias-label-tertiary)', fontSize: 11, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' };

    function headline(store, t) {
      const list = store.providers || [];
      if (!list.length) return t.loading;
      const ok = list.filter(function (p) { return p.status === 'ok'; });
      if (!ok.length) return t.empty;
      const parts = ok.slice(0, 2).map(function (p) {
        const n = String(p.text || '').replace(/[^\d.]/g, '');
        if (p.unit === '魔粒' && n) return '魔粒 ' + n;
        return p.text;
      });
      if (ok.length > 2) parts.push((ok.length - 2) + '+' );
      return parts.join(' · ');
    }

    function DetailList(props) {
      const t = props.t;
      const list = (props.providers || []).slice(0, PANEL_LIMIT);
      if (!list.length) return h('div', { style: panel }, t.empty);
      return h('div', { style: panel },
        list.map(function (p) {
          return h('div', { key: p.id, style: rowBase, title: hint(p, t) },
            h('span', { style: Object.assign({}, dot, { background: dotColor(p.status) }) }),
            h('span', { style: rowLabel }, p.label || p.id),
            h('span', { style: p.status === 'ok' ? Object.assign({}, rowValue, strong) : Object.assign({}, rowValue, { color: 'var(--dsw-alias-label-tertiary)' }) }, statusText(p, t)),
            h('span', { style: rowNote }, p.status === 'ok' ? (p.sub || p.note || '') : (p.status === 'noapi' ? (p.note || '') : (p.error || p.sub || ''))),
          );
        }),
        h('div', { style: { display: 'flex', justifyContent: 'space-between', gap: 8, marginTop: 4, paddingLeft: 4 } },
          h('span', null, props.updated ? t.updated + ' ' + props.updated : ''),
          h('button', {
            type: 'button',
            style: Object.assign({}, pillBase, { padding: '1px 8px', fontSize: 11 }),
            onClick: function (ev) { ev.stopPropagation(); refresh(true); },
          }, t.refresh),
        ),
      );
    }

    function DockBadge(props) {
      const s = useQuota();
      const t = props.lang === 'en' ? L.en : L.zh;
      const [open, toggle] = useToggle();
      const [hover, bind] = useHover();
      const ready = s.counts ? s.counts.ok : (s.providers || []).filter(function (p) { return p.status === 'ok'; }).length;
      return h('div', Object.assign({ style: shell }, bind),
        h('button', {
          type: 'button',
          'aria-expanded': open,
          'aria-label': t.badge,
          title: open ? t.close : t.open,
          onClick: function (ev) { ev.stopPropagation(); if (s.status === 'idle') refresh(); toggle(); },
          style: Object.assign({}, pillBase, hover || open ? {
            color: 'var(--dsw-alias-label-primary)',
            borderColor: 'var(--dsw-alias-border-l2)',
            background: 'var(--dsw-alias-bg-layer-2)',
          } : null),
        },
          h('span', { style: Object.assign({}, dot, { background: dotColor(s.status === 'error' ? 'error' : (ready ? 'ok' : 'idle')) }) }),
          h('span', null, t.title),
          h('span', { style: strong }, headline(s, t)),
          ready > 1 ? h('span', { style: { color: 'var(--dsw-alias-label-tertiary)' } }, ready + t.okUnit) : null,
          h('span', { style: { fontSize: 10 } }, open ? '▴' : '▾'),
        ),
        open ? h(DetailList, { t: t, providers: s.providers, updated: stampText(s.at) }) : null,
      );
    }

    function MenuRow(props) {
      const s = useQuota();
      const t = props.lang === 'en' ? L.en : L.zh;
      const [hover, bind] = useHover();
      const [detailOpen, setDetailOpen] = React.useState(false);
      const mainText = headline(s, t);
      const updated = s.at ? stampText(s.at) : '';
      const failText = s.error ? t.fail + ': ' + s.error : '';
      return h('div', Object.assign({
        role: 'menuitem',
        title: failText || (updated ? t.updated + ' ' + updated : t.open),
        onClick: function (ev) { ev.stopPropagation(); setDetailOpen(function (v) { return !v; }); },
      }, bind, {
        style: {
          display: 'flex', flexDirection: 'column', alignItems: 'stretch', gap: 2,
          width: '100%', padding: '6px 10px', borderRadius: 8, boxSizing: 'border-box',
          cursor: 'pointer', fontFamily: 'inherit', fontSize: 13, lineHeight: '20px',
          color: 'var(--dsw-alias-label-primary)',
          background: hover ? 'var(--dsw-alias-bg-layer-2)' : 'transparent',
        },
      }),
        h('div', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 } },
          h('span', { style: { display: 'inline-flex', alignItems: 'center', gap: 8, color: 'var(--dsw-alias-label-secondary)' } },
            h('span', { style: Object.assign({}, dot, { background: dotColor(s.status === 'error' ? 'error' : 'ok') }) }),
            t.row,
          ),
          h('span', { style: Object.assign({}, strong, { fontVariantNumeric: 'tabular-nums' }) }, mainText),
        ),
        detailOpen ? h(DetailList, { t: t, providers: s.providers, updated: updated }) : null,
      );
    }

    function pickLang(ctx) {
      try {
        const svc = ctx && typeof ctx.get === 'function' ? ctx.get('locale') : null;
        const raw = svc && (svc.language || svc.locale || (typeof svc.get === 'function' ? svc.get('language') : ''));
        if (typeof raw === 'string' && raw && raw.toLowerCase().indexOf('zh') !== 0) return 'en';
      } catch (e) { /* locale 服务形态不定，中文兜底 */ }
      return (navigator.language || 'zh').toLowerCase().indexOf('zh') === 0 ? 'zh' : 'en';
    }

    return {
      inject: ['slots'],
      apply(ctx) {
        const lang = pickLang(ctx);

        ctx.effect(function () {
          refresh();
          const timer = window.setInterval(function () { refresh(); }, REFRESH_MS);
          const onFocus = function () {
            if (Date.now() - store.at > FOCUS_MIN_AGE_MS) refresh();
          };
          window.addEventListener('focus', onFocus);
          return function () {
            window.clearInterval(timer);
            window.removeEventListener('focus', onFocus);
          };
        }, 'quota-hub.refresh');

        ctx.slots.inject('conversation.composer.dock', function () {
          return ctx.slots.register({
            name: 'conversation.composer.dock',
            id: 'quota-hub.summary',
            order: 5,
            label: lang === 'en' ? L.en.badge : L.zh.badge,
          }, function () { return h(DockBadge, { lang: lang }); });
        });

        ctx.slots.inject('conversation.input.model.options', function () {
          return ctx.slots.register({
            name: 'conversation.input.model.options',
            id: 'quota-hub.rows',
            order: 100,
            label: lang === 'en' ? L.en.row : L.zh.row,
          }, function () { return h(MenuRow, { lang: lang }); });
        });
      },
    };
  },
});
