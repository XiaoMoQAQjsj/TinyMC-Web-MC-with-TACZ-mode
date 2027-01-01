/* TinyMC 配置文件 —— 改完保存、刷新页面就生效（不用重新打包）
 *
 * experimentalCrossDim  实验性跨维度联机
 *   true（默认）：房主和客人都能正常通过传送门往返主世界 / 下界 / 末地，
 *                  区块、方块、方块实体和实体都由房主持有的世界按原版方式同步。
 *   false        ：需要时仍可手动关闭跨维度（房间有人时传送到一半会被拦下）。
 *
 * rooms                 联机房间服务地址
 *   留空 = 用打开这个页面的那台机器（tinymc-lan-server.py / server.js 起的服务）。
 *   填了就连这个固定地址，例如 'http://192.168.1.10:8080'。
 */
window.GAME_CONFIG = {
  experimentalCrossDim: true,
  rooms: ''
};
