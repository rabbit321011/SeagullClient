/* SeagullClient 终端配置模板：复制本文件为 public/config.js 后修改 */
window.DS = {
  // SuperSeagullSystem 数据层地址
  url: 'http://127.0.0.1:3100/rpc',

  // 终端凭据，形如 "<id>:<secret>"，对应数据层 config.json 里的 keys
  key: 'dev:your-secret-here',

  // 默认显示的 QQ 账号（留空则自动选择第一个在线账号）
  account: '',

  // 增量消息轮询间隔（毫秒）
  pollMs: 200,

  // 是否拉取真实 QQ 头像；设为 false 则使用内置贴图占位
  avatars: true,

  // 仅当客户端与 SuperSeagullSystem 部署在同一台机器时设为 true（拖拽文件直接传本地路径）
  sameHost: false
};
