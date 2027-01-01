'use strict';

// The colour emoji the game draws in text (ui.js Font): the AI companion's set, 8 per row of emoji.webp (64 x 64 each),
// made with gpt-image-2.5-sunburst (2026-11-01). Any other emoji is drawn by the device's own font
window.EMOJI = {
  // v53：发布包里没有附带 emoji.webp；留空则使用设备自带字体绘制 emoji，不再请求一个 404 文件
  src: '',
  size: 64,
  cols: 8,
  chars: '😀😄😆😊😉😍🥰😋😎🤔😮😢😭😤😴🥳🤗😇👍👏💪✨⭐🔥💧🌊🐳🐟💎❤💙🎉🎁🌙☀🌈🍖🍎🏠🌲🌸💤❓❗💡👀⚔⛏'
};
