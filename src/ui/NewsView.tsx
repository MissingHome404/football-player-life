// Halaman Berita: koran & portal bola fiktif menulis tentang kariermu, klubmu, liga, dan dunia.
// Berita tentangmu mendapat kolom komentar netizen.

import { useEffect, useState } from 'react';
import { useGame } from './store';
import { PageTitle } from './CareerHome';
import { NEWS_KIND_LABEL } from '../game/sim/news';
import { MarketList } from './NemesisPanel';
import { WorldHistory } from './WorldHistory';
import { mediaPersona } from '../game/sim/interview';
import type { NewsItem, NewsKind } from '../game/types';

const KIND_ICON: Record<NewsKind, string> = {
  match: '⚽',
  league: '🏟️',
  transfer: '✍️',
  injury: '🩹',
  milestone: '🎯',
  gossip: '📸',
  intl: '🌏',
  award: '🏆',
  world: '🌍',
};

type Filter = 'semua' | 'aku' | 'liga' | 'transfer' | 'gosip';
const FILTERS: { id: Filter; label: string; test: (n: NewsItem) => boolean }[] = [
  { id: 'semua', label: 'Semua', test: () => true },
  { id: 'aku', label: 'Tentang kamu', test: (n) => !!n.me },
  { id: 'liga', label: 'Liga & dunia', test: (n) => n.kind === 'league' || n.kind === 'world' },
  { id: 'transfer', label: 'Transfer', test: (n) => n.kind === 'transfer' },
  { id: 'gosip', label: 'Gosip', test: (n) => n.kind === 'gossip' },
];

const fmt = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString('id-ID', { day: 'numeric', month: 'short', year: 'numeric' });
const likes = (n: number) => (n >= 1000 ? `${(n / 1000).toFixed(n >= 10000 ? 0 : 1)}rb` : String(n));

export function NewsCard({ n, fresh, open = false }: { n: NewsItem; fresh?: boolean; open?: boolean }) {
  const [show, setShow] = useState(open);
  const fans = n.fans ?? [];
  return (
    <article className={`news-card${n.me ? ' me' : ''}${n.tone === 1 ? ' up' : n.tone === -1 ? ' down' : ''}`}>
      <div className="news-meta muted small">
        <span>
          {KIND_ICON[n.kind]} {NEWS_KIND_LABEL[n.kind]} · <b>{n.source}</b>
        </span>
        <span>
          {fresh && <span className="pill ok">Baru</span>} {fmt(n.date)}
        </span>
      </div>
      <h3 className="news-title">{n.title}</h3>
      <p className="news-body">{n.body}</p>
      {!!fans.length && (
        <div className="news-fans">
          <button className="link small" onClick={() => setShow(!show)}>
            💬 {fans.length} komentar netizen {show ? '▲' : '▼'}
          </button>
          {show && (
            <ul>
              {fans.map((f, i) => (
                <li key={i} className={f.mood === 1 ? 'fan-pos' : f.mood === -1 ? 'fan-neg' : ''}>
                  <span className="fan-user">{f.user}</span> {f.text}
                  <span className="muted small"> ❤ {likes(f.likes)}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </article>
  );
}

export function NewsView() {
  const career = useGame((s) => s.career)!;
  const markNewsSeen = useGame((s) => s.markNewsSeen);
  const [filter, setFilter] = useState<Filter | 'bursa' | 'dunia'>('semua');
  const events = useGame((s) => s.world?.history?.length ?? 0);
  const persona = useGame((s) => (s.career ? mediaPersona(s.career) : null));
  const transfers = useGame((s) => s.world?.transfers?.length ?? 0);
  // tanggal "sudah dibaca" saat halaman dibuka, supaya label Baru tetap terlihat selama halaman terbuka
  const [seen] = useState(career.newsSeen ?? '');
  useEffect(() => {
    markNewsSeen();
  }, [markNewsSeen, career.currentDate]);
  const news = career.news ?? [];
  const f = FILTERS.find((x) => x.id === filter) ?? FILTERS[0];
  const list = news.filter(f.test);
  const mine = news.filter((n) => n.me);
  const pos = mine.filter((n) => n.tone === 1).length;
  const neg = mine.filter((n) => n.tone === -1).length;
  return (
    <div>
      <PageTitle
        title="Berita"
        sub="Apa kata media dan netizen tentang kamu, klubmu, dan sepak bola minggu ini"
        right={
          mine.length ? (
            <span className="pill">
              Citra media: {pos} positif · {neg} negatif
              {persona && ` · persona: ${persona}`}
            </span>
          ) : undefined
        }
      />
      <div className="chips" style={{ marginBottom: 12 }}>
        {FILTERS.map((x) => (
          <button key={x.id} className={`chip${filter === x.id ? ' sel' : ''}`} onClick={() => setFilter(x.id)}>
            {x.label} ({news.filter(x.test).length})
          </button>
        ))}
        <button className={`chip${filter === 'bursa' ? ' sel' : ''}`} onClick={() => setFilter('bursa')}>
          🔁 Bursa transfer dunia ({transfers})
        </button>
        <button className={`chip${filter === 'dunia' ? ' sel' : ''}`} onClick={() => setFilter('dunia')}>
          🌍 Kabar dunia ({events})
        </button>
      </div>
      {filter === 'bursa' ? (
        <MarketList />
      ) : filter === 'dunia' ? (
        <WorldHistory />
      ) : list.length ? (
        <div className="news-list">
          {list.map((n, i) => (
            <NewsCard key={`${n.id}:${i}`} n={n} fresh={n.date > seen} open={i === 0 && !!n.me} />
          ))}
        </div>
      ) : (
        <p className="muted">Belum ada berita. Tekan "Lanjut" untuk menjalani minggu, media akan mulai menulis tentangmu.</p>
      )}
    </div>
  );
}

/** Kartu ringkas di beranda: 3 berita terbaru */
export function NewsPreview() {
  const career = useGame((s) => s.career)!;
  const go = useGame((s) => s.go);
  const news = (career.news ?? []).slice(0, 3);
  if (!news.length) return null;
  return (
    <section className="panel">
      <div className="card-head">
        <h2>📰 Berita terbaru</h2>
        <button className="link small" onClick={() => go({ kind: 'news' })}>
          Semua berita →
        </button>
      </div>
      <ul className="ib-mini">
        {news.map((n, i) => (
          <li key={`${n.id}:${i}`}>
            <button className="ib-mini-row" onClick={() => go({ kind: 'news' })}>
              <span className="ib-mini-title">
                {KIND_ICON[n.kind]} {n.title}
              </span>
              <span className="muted small">
                {n.source}
                {n.fans?.length ? ` · 💬 ${n.fans.length}` : ''}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
