// 表紙の絵。フリップを持つ4人のうち、1人だけ耳がある。
const person = (x, y, color, text, wolf) => `
<g transform="translate(${x} ${y})">
  <path d="M-46 150c0-52 18-78 46-78s46 26 46 78z" fill="${color}"/>
  <path d="M8 73c24 5 38 31 38 77H20c4-34 0-60-12-77z" fill="#000" opacity=".13"/>
  ${wolf ? '<path d="M-33 34-34-22Q-20-14-4 6L0 34zM33 34 34-22Q20-14 4 6L0 34z" fill="#23201a"/><path d="M-28 11-29-12-15 2zM28 11 29-12 15 2z" fill="#d3301f"/>' : ''}
  <circle cy="36" r="34" fill="${wolf ? '#23201a' : '#ffe9d2'}"/>
  ${wolf ? '<path d="M-20 44c6-9 34-9 40 0 2 16-10 25-20 25s-22-9-20-25z" fill="#f3ece0"/><path d="M-6 45h12l-6 7z" fill="#23201a"/><path d="M-9 57q9 7 18 0" fill="none" stroke="#23201a" stroke-width="3" stroke-linecap="round"/>'
    : `<path d="M-34 34c-2-26 14-38 34-38s36 12 34 38c-8-6-12-14-14-20-12 8-36 10-46 8-2 4-4 8-8 12z" fill="${color}"/><path d="M-34 34c-2-26 14-38 34-38s36 12 34 38c-8-6-12-14-14-20-12 8-36 10-46 8-2 4-4 8-8 12z" fill="#000" opacity=".45"/><path d="M-7 53q7 6 14 0" fill="none" stroke="#23201a" stroke-width="3" stroke-linecap="round"/>`}
  <g fill="${wolf ? '#ffd52e' : '#23201a'}"><circle cx="-12" cy="${wolf ? 32 : 38}" r="4"/><circle cx="12" cy="${wolf ? 32 : 38}" r="4"/></g>
  <g transform="rotate(${wolf ? 5 : -3} 0 112)">
    <rect x="-56" y="84" width="118" height="58" rx="5" fill="#23201a" opacity=".22"/>
    <rect x="-60" y="80" width="118" height="58" rx="5" fill="#fff" stroke="#23201a" stroke-width="4"/>
    <text y="116" text-anchor="middle" font-size="${text.length > 5 ? 14 : 17}" font-weight="800" fill="${wolf ? '#d3301f' : '#23201a'}">${text}</text>
  </g>
  <circle cx="-58" cy="112" r="10" fill="${wolf ? '#23201a' : '#ffe9d2'}" stroke="#23201a" stroke-width="3"/><circle cx="58" cy="112" r="10" fill="${wolf ? '#23201a' : '#ffe9d2'}" stroke="#23201a" stroke-width="3"/>
</g>`;
const says = text => `<g><path d="M150 14h260a10 10 0 0 1 10 10v38a10 10 0 0 1-10 10H294l-14 15-14-15H150a10 10 0 0 1-10-10V24a10 10 0 0 1 10-10z" fill="#23201a"/><text x="280" y="52" text-anchor="middle" font-size="25" font-weight="800" fill="#ffd52e">${text}</text></g>`;
/** 4人の絵。お題があれば上に出す */
const scene = (topic, texts, label, board = '') => `<svg class="cover" viewBox="0 ${topic || board ? 0 : 88} 560 ${topic || board ? 300 : 212}" role="img" aria-label="${label}">
<circle cx="280" cy="${topic || board ? 190 : 285}" r="190" fill="#ffe680"/>
${topic ? says(topic) : board}
${person(72, 140, '#1f5fd6', texts[0])}${person(210, 128, '#12897b', texts[1])}${person(350, 128, '#8a8375', texts[2], true)}${person(488, 140, '#e8743b', texts[3])}
<path d="M0 280h560v20H0z" fill="#e0a800"/></svg>`;
/** みんなの線でできていくネコの絵 */
const cat = `<rect x="186" y="6" width="188" height="118" rx="8" fill="#fff" stroke="#23201a" stroke-width="4"/><g fill="none" stroke-width="6" stroke-linecap="round" stroke-linejoin="round">
<path d="M246 52l-4-30 22 14q16-4 32 0l22-14-4 30" stroke="#d3301f"/><path d="M246 52c-12 30 8 54 34 54s46-24 34-54" stroke="#1f5fd6"/><path d="M262 62v6M298 62v6" stroke="#23201a"/><path d="M268 84q6 8 12 0 6 8 12 0" stroke="#1d9a4a"/><path d="M206 66l24 6M204 88l26-3" stroke="#f08a00"/></g>`;
export const covers = {
  odai: scene('東京といえば？', ['東京タワー', '東京タワー', 'ディズニー', '東京タワー'], '「東京といえば」に、3人は東京タワー、1人だけ耳のある人がディズニーと答えている絵'),
  word: scene('', ['ハンバーガー', 'ハンバーガー', 'サンドイッチ', 'ハンバーガー'], '3人はハンバーガー、1人だけ耳のある人がサンドイッチの札を持っている絵'),
  draw: scene('', ['ネコ', 'ネコ', '？？？', 'ネコ'], '色の違う線を重ねてネコの絵を描く4人。1人だけ耳のある人の札は「？？？」になっている絵', cat),
};
