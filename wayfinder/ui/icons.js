const paths = {
  plus:'M12 5v14M5 12h14', x:'m6 6 12 12M6 18 18 6', menu:'M4 6h16M4 12h16M4 18h16',
  filter:'M3 7h5m4 0h9M3 17h9m4 0h5M8 4v6m8 4v6',
  up:'M12 20V4m-7 7 7-7 7 7', arrow:'M4 12h16m-7-7 7 7-7 7',left:'M20 12H4m7-7-7 7 7 7',
  link:'M9 15 15 9M8 10 6 12a4.2 4.2 0 0 0 6 6l2-2m2-2 2-2a4.2 4.2 0 1 0-6-6l-2 2',
  globe:'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0ZM3 12h18M12 3c-5 5-5 13 0 18 5-5 5-13 0-18Z',
  clock:'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0ZM12 6v6l4 2',
  watch:'M2 12Q12-3 22 12 12 27 2 12ZM15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0Z',
  edit:'m15 5 4 4m-16 12 5-1L21 7l-4-4L4 16Zm10 0h8',
  layers:'M2 7 12 2l10 5-10 5Zm0 5 10 5 10-5M2 17l10 5 10-5',
  play:'m7 4 13 8-13 8Z',shield:'m12 2 8 3v6c0 5-4 9-8 11-4-2-8-6-8-11V5Zm-4 10 3 3 5-6',
  cpu:'M5 5h14v14H5Zm4 4h6v6H9Zm0-7v3m6-3v3m6 4h-2m2 6h-2m-4 6v-2m-6 2v-2m-6-4h2M3 9h2',
  help:'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0ZM9 9a3 3 0 1 1 4 3c-1 .4-1 1-1 2m0 3v.1',
  gear:'M15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0ZM10 2h4l.5 2.5 2 1.2L19 5l2 3-2 2v4l2 2-2 3-2.5-.7-2 1.2L14 22h-4l-.5-2.5-2-1.2L5 19l-2-3 2-2v-4L3 8l2-3 2.5.7 2-1.2Z',
  download:'M12 3v12m-5-5 5 5 5-5M4 15v5h16v-5',trash:'M4 6h16M9 6V3h6v3M6 6l1 15h10l1-15m-8 4v7m4-7v7',
  copy:'M8 8h12v13H8ZM4 16V3h12', done:'M4 12 9 17 20 6', activity:'M2 12h5l3-7 4 14 3-7h5',
  warning:'M12 3 2 21h20ZM12 9v5m0 3v.2', source:'M5 3h10l4 4v14H5ZM14 3v5h5m-10 4h6m-6 4h6',
  review:'M12 3 2 21h20ZM12 9v5m0 3v.2',wait:'M6 3h12m-12 18h12M7 3v5l10 8v5M17 3v5L7 16v5'
};
export function icon(name) {
  const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');
  svg.setAttribute('viewBox','0 0 24 24');
  svg.setAttribute('aria-hidden',true);
  const path=document.createElementNS(svg.namespaceURI,'path');
  path.setAttribute('d',paths[name]);
  svg.append(path);
  return svg;
}
