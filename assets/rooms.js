/**
 * 房间清单 —— 想加房间就在这里加一行，保存后刷新网站就多一个房间。
 * id：网址 #id 用的名字，只能用小写字母 / 数字 / 短横线，不能重复
 * name：英文界面显示的名字
 * zh：中文界面显示的名字（可省，省了就用 name）
 *
 * 例：{ id: 'random', name: 'Random', zh: '随便聊' },
 */

export const ROOMS = [
  { id: 'lobby', name: 'Lobby', zh: '大厅' },
  { id: 'general', name: 'General', zh: '综合' },
  { id: 'school', name: 'School Room', zh: '学校房间' },
];
