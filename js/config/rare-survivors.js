// v6.1 六位稀有特质幸存者：发现即永久生效，单角色加成严格 ≤10%。
// 配置只描述倍率 / 文案，实际求和与去重由 engine/rare-roster.js 完成。

export const RARE_DROP_RATE = 0.08;
export const RARE_PITY_LIMIT = 11; // 第 12 抽硬保底

export const RARE_SURVIVORS = [
  {
    id: 'gasmask_vet', name: '老枪·陈', title: '防毒面具老兵', icon: 'mask',
    quote: '滤芯快见底了，但子弹管够。',
    desc: '小队战力 +6%', bonus: { squadAtk: 0.06 },
  },
  {
    id: 'welder_mech', name: '扳手·林', title: '焊枪机械师', icon: 'welder',
    quote: '这堆废铁焊一焊还能再撑三年。',
    desc: '废料产出 +8%', bonus: { scrap: 0.08 },
  },
  {
    id: 'wasteland_agronomist', name: '穗姐·周', title: '废土农艺师', icon: 'sprout',
    quote: '营养液调准了，今晚能多加半勺菜。',
    desc: '食物产出 +8%', bonus: { food: 0.08 },
  },
  {
    id: 'well_engineer', name: '老泵·赵', title: '深井水工', icon: 'pump',
    quote: '水压稳得很，滤膜刚换过新的。',
    desc: '净水产出 +8%', bonus: { water: 0.08 },
  },
  {
    id: 'field_medic', name: '纱布·苏', title: '战地军医', icon: 'medic',
    quote: '别硬扛，退下来包扎好再上墙。',
    desc: '防线耐久回复 / 承伤减免 +10%', bonus: { defense: 0.10 },
  },
  {
    id: 'signal_operator', name: '频段·陆', title: '旧世信号员', icon: 'radio',
    quote: '截获一段旧卫星杂音，正在解码。',
    desc: '科研数据产出 +10%', bonus: { data: 0.10 },
  },
];

export const RARE_SURVIVOR_MAP = Object.fromEntries(RARE_SURVIVORS.map(r => [r.id, r]));
export const RARE_SURVIVOR_IDS = RARE_SURVIVORS.map(r => r.id);

export function createRareRosterState() {
  return { discovered: [], pity: 0, lastUnlocked: null };
}
