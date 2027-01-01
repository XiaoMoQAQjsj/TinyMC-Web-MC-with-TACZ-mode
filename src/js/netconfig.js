// TinyMC 局域网版配置（本文件由改造脚本生成）
window.NET_CONFIG = {
  // 置空：不连云端房间服务 —— 登录/关注/三连的门槛、公共房间列表会一起失效
  rooms: '',
  // 信令服务器与页面同源（server.js 同时托管页面和 /p2p）
  p2p: (location.protocol === 'https:' ? 'https://' : 'http://') + location.host,
  share: '',
  // 每个房间的人数上限，服务器端 ROOM_MAX 与它保持一致
  maxPlayers: 8
};

