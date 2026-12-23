import { html } from './vendor/preact-htm.js';

const WALLS = ['#f2c14e', '#e9785a', '#7cc6b8', '#f3a6a0', '#9fb7e8', '#f6e0b5', '#b7d36b', '#d9a5d6', '#f08c42', '#8fd0e6', '#e8e3da', '#d97a8c', '#c9b38c', '#a5dcae', '#f7cf8d', '#a9a4d8'];
const ROOFS = ['#a63d2f', '#35505f', '#8a3b52', '#2f6f73', '#7a4128', '#4b6b3c', '#8c2f3a', '#3e4f86', '#5a3a4e', '#b5522d', '#c2483a', '#2d5a55', '#6b2f3a', '#7d5230', '#3a6480', '#93402f'];
const SKIN = ['#8d5a3a', '#f1c7a3', '#c98d62', '#e3ab80', '#6b422b', '#d79a6d'];
const HAIR = ['#2a1b18', '#4a2a1a', '#1d1d24', '#8a4a22', '#d8d3cc', '#b5702e'];

const roof = [
  html`<path d="M4 48 50 10 96 48Z"/>`,
  html`<path d="M6 48C8 18 30 10 50 10s42 8 44 38Z"/>`,
  html`<path d="M6 48V30h12v7h12v-7h12v7h16v-7h12v7h12v-7h12v18Z"/>`,
  html`<path d="M6 48 12 12 94 32V48Z"/>`,
];
const hair = [
  html`<path d="M37 70c-1-13 27-15 26 0-3-5-9-7-13-7s-10 2-13 7Z"/>`,
  html`<path d="M36 82c-4-24 32-26 28 0l-4 1c1-9-2-14-6-16-6 3-12 2-14 1-1 5-1 9 0 15Z"/>`,
  html`<g><circle cx="50" cy="57" r="5"/><path d="M37 70c0-12 26-12 26 0-7-4-19-4-26 0Z"/></g>`,
  html`<path d="M37 69c2-5 1-9 6-9 2-4 7-3 8-1 5-3 9 1 9 4 3 1 3 4 3 6-8-4-18-4-26 0Z"/>`,
  html`<g><path d="M34 66h32v3H34z"/><path d="M39 67c0-12 22-12 22 0Z"/></g>`,
];

export function House({ seat = 0, dead, cls = '' }) {
  const i = seat % 16;
  const k = seat >> 4; // past 16 houses, the same walls get a new roof and a new neighbour
  return html`<svg class=${'house ' + (dead ? 'dead ' : '') + cls} viewBox="0 0 100 108" aria-hidden="true">
    <path d="M${i % 2 ? 22 : 68} 34V8h11v26Z" fill=${ROOFS[(i + 5) % 16]}/>
    <path d="M12 44h76v64H12Z" fill=${WALLS[i]}/>
    <path d="M74 44h14v64H74Z" fill="#0b2a33" opacity=".17"/>
    <g fill=${ROOFS[(i + k * 7) % 16]}>${roof[(i * 7 + (i >> 2) + k) % 4]}</g>
    <path d="M12 48h76v5H12Z" fill="#0b2a33" opacity=".2"/>
    <rect x="28" y="56" width="44" height="38" rx=${i % 3 === 1 ? 19 : 4} class="frame"/>
    <svg x="31" y="59" width="38" height="32" viewBox="31 59 38 32">
      <rect x="31" y="59" width="38" height="32" rx=${i % 3 === 1 ? 16 : 2} class="pane"/>
      ${dead ? html`<g class="boards"><path d="m29 64 42 6v7l-42-6zM29 84l42-9v7l-42 9z"/></g>` : html`
      <g class="who">
        <path d="M34 96c0-12 32-12 32 0Z" fill=${ROOFS[(i + 3) % 16]}/>
        <ellipse cx="50" cy="74" rx="12" ry="13" fill=${SKIN[(i * 5 + k * 2) % 6]}/>
        <g fill=${HAIR[(i * 5 + 1 + k) % 6]}>${hair[(i + k * 2) % 5]}</g>
        <g class="eyes"><circle cx="45.500" cy="75" r="1.700"/><circle cx="54.500" cy="75" r="1.700"/></g>
        <path d=${i % 2 ? 'M46 81q4 3 8 0' : 'M47 81.500h6'} class="mouth"/>
      </g>`}
    </svg>
    <path d="M25 93h50v5H25Z" fill="#fff6e6"/>
  </svg>`;
}

export const Hat = () => html`<g><path d="M8 40c10 7 54 7 64 0-5-3-12-4-15-5L52 14c-3-4-8 0-12 0s-9-4-12 0l-5 21c-3 1-10 2-15 5Z"/><path d="m24 31 1-5c9 3 21 3 30 0l1 5c-9 4-23 4-32 0Z" fill="#e8553c"/></g>`;

const marks = {
  mafia: html`<${Hat}/>`,
  doctor: html`<g><rect x="12" y="20" width="56" height="38" rx="7"/><path d="M29 20v-7h22v7" fill="none" stroke="currentColor" stroke-width="5"/><path d="M36 27h8v8h8v8h-8v8h-8v-8h-8v-8h8Z" fill="#e8553c"/></g>`,
  detective: html`<g><circle cx="34" cy="29" r="17" fill="none" stroke="currentColor" stroke-width="7"/><path d="m46 41 20 19" stroke="#e8553c" stroke-width="9" stroke-linecap="round"/></g>`,
  villager: html`<g><path d="M6 34 40 8l34 26-5 5-5-4v25H16V35l-5 4Z"/><path d="M33 60V44h14v16Z" fill="#e8553c"/></g>`,
};
export const Mark = ({ role, size = 64 }) => html`<svg class="mark" width=${size} height=${size * 0.85} viewBox="0 0 80 68" fill="currentColor" aria-hidden="true">${marks[role]}</svg>`;

export const Sky = () => html`<div class="sky" aria-hidden="true">
  <i class="orb"></i>
  <svg class="stars" viewBox="0 0 400 200" preserveAspectRatio="xMidYMin slice">${[[30, 40], [80, 90], [120, 24], [170, 70], [215, 30], [250, 110], [300, 52], [345, 22], [372, 96], [60, 140], [330, 150], [145, 130]].map(([x, y], i) => html`<circle cx=${x} cy=${y} r=${i % 3 ? 0.5 : 0.9}/>`)}</svg>
  <svg class="hills" viewBox="0 0 800 220" preserveAspectRatio="none"><path class="h1" d="M0 90C120 20 230 30 340 80s260 60 460-30v170H0Z"/><path class="h2" d="M0 140c160-60 300-20 420 6s250 10 380-40v114H0Z"/></svg>
</div>`;

export const Poster = () => html`<div class="poster" aria-hidden="true">
  <svg class="far" viewBox="0 0 700 120" preserveAspectRatio="xMidYMax slice"><path d="M0 120V80l30-22 30 22v-18h40V40l25-20 25 20v40h30V58h50v14l28-22 28 22v-30h12V26h16v16h14v36h40V60l30-24 30 24v16h44V50h50v26l26-20 26 20V44l22-26 22 26v30h32V62h20v58Z"/></svg>
  <div class="row">${[1, 8, 3, 6, 0].map((s) => html`<${House} seat=${s}/>`)}</div>
  <svg class="crook" viewBox="0 0 80 130"><path d="M12 130c-4-44 4-66 16-74h24c12 8 20 30 16 74Z" fill="#0b2229"/><path d="M28 56 40 74l12-18-4-6H32Z" fill="#f6efe2"/><path d="m37 60 3 22 3-22Z" fill="#e8553c"/><ellipse cx="40" cy="44" rx="13" ry="14" fill="#c98d62"/><path d="M26 40h28v7c-9 3-19 3-28 0Z" fill="#0b2229"/><circle cx="35" cy="44" r="2" fill="#fff"/><circle cx="46" cy="44" r="2" fill="#fff"/><g fill="#0b2229"><${Hat}/></g></svg>
</div>`;
