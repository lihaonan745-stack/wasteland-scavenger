// 无线电电报事件（12 个）：全部进入收件箱，最多囤积 5 条未读，不再强制弹窗卡屏
// 每条电报固定 3 个选项，tags 分别为 safe（稳健）/ balanced（均衡）/ bold（进取），供「无线电自动协议」自动抉择
// effects 结构：{ res:{资源:+/-}, buffs:[{stat:'prod'|'loot'|'drop'|'crit'|'rest', mult, sec}], item:{quality}, survivor:1 }

export const EVENT_INBOX_MAX = 5;
export const EVENT_FIRST_DELAY = 75; // 开局首条电报延迟（秒）
export const EVENT_MIN_GAP = 150;
export const EVENT_MAX_GAP = 300;
export const EVENT_RETRY_SEC = 30; // 收件箱满时多久后再尝试投递
export const RADIO_PROTOCOLS = {
  safe: { id: 'safe', name: '稳健协议', icon: '🛡️', desc: '始终选择最稳妥、无消耗的选项。' },
  balanced: { id: 'balanced', name: '均衡协议', icon: '⚖️', desc: '权衡收益与消耗，选择均衡选项。' },
  bold: { id: 'bold', name: '进取协议', icon: '🔥', desc: '优先选择高收益的冒险选项（资源不足时自动降级）。' },
};

export const EVENTS = [
  {
    id: 'caravan', title: '铁皮房车商队', icon: '🚐',
    text: '一辆焊满铁皮与尖刺的房车停在安全屋外，喇叭里循环播放着走调的旧世界广告词。车斗里堆着罐头、净水和看不出年份的零件，司机警惕地扫视着公路尽头的尸群。',
    choices: [
      { tag: 'safe', label: '礼貌送行', preview: '净水 +25', effects: { res: { water: 25 } } },
      { tag: 'balanced', label: '公平交易', preview: '支付 40 废料 → 食物 +80、净水 +60', cost: { scrap: 40 }, effects: { res: { food: 80, water: 60 } } },
      { tag: 'bold', label: '尾随捡漏', preview: '废料 +35，全局产出 +20%（120 秒）', effects: { res: { scrap: 35 }, buffs: [{ stat: 'prod', mult: 1.2, sec: 120 }] } },
    ],
  },
  {
    id: 'supply_crate', title: '废墟补给箱', icon: '📦',
    text: '尸潮刚刚过境，安全屋外的铁丝网下挂着半埋的军用补给箱。锁扣锈得厉害，箱盖上印着已经模糊的旧世界编号。',
    choices: [
      { tag: 'safe', label: '谨慎拆箱', preview: '废料 +30', effects: { res: { scrap: 30 } } },
      { tag: 'balanced', label: '撬开夹层', preview: '废料 +45、净水 +25', effects: { res: { scrap: 45, water: 25 } } },
      { tag: 'bold', label: '暴力破拆', preview: '支付 15 食物 → 废料 +90', cost: { food: 15 }, effects: { res: { scrap: 90 } } },
    ],
  },
  {
    id: 'distress_signal', title: '屋顶求救信号', icon: '📻',
    text: '短波里传来断断续续的求救声，坐标指向三公里外一栋被尸群围困的公寓楼顶。信号每隔十秒重复一次，像是在等一个回应。',
    choices: [
      { tag: 'safe', label: '记录坐标', preview: '废料 +25', effects: { res: { scrap: 25 } } },
      { tag: 'balanced', label: '回应并指路', preview: '支付 30 食物 → 新幸存者加入营地', cost: { food: 30 }, effects: { survivor: 1 } },
      { tag: 'bold', label: '追踪信号源', preview: '支付 25 废料 → 获得 1 件精良装备，掉落 +20%（180 秒）', cost: { scrap: 25 }, effects: { item: { quality: 1 }, buffs: [{ stat: 'loot', mult: 1.2, sec: 180 }] } },
    ],
  },
  {
    id: 'dust_storm', title: '尸潮过境警报', icon: '🧟',
    text: '瞭望塔的警报骤然响起——地平线上涌来黑压压的尸潮，正沿着废土公路朝安全屋推进。所有人手都握紧了武器，无线电里只剩下杂音。',
    choices: [
      { tag: 'safe', label: '闭门检修', preview: '全局产出 +12%（240 秒）', effects: { buffs: [{ stat: 'prod', mult: 1.12, sec: 240 }] } },
      { tag: 'balanced', label: '照常作业', preview: '废料 +40、食物 +20', effects: { res: { scrap: 40, food: 20 } } },
      { tag: 'bold', label: '冒尘抢收', preview: '支付 20 净水 → 废料 +80、全局产出 +20%（120 秒）', cost: { water: 20 }, effects: { res: { scrap: 80 }, buffs: [{ stat: 'prod', mult: 1.2, sec: 120 }] } },
    ],
  },
  {
    id: 'strange_well', title: '井水异味', icon: '🪣',
    text: '深井打上来的水泛着一层淡淡的油光，还带着一丝腐臭，八成是上游漂来了沾染尸液的脏水。喝是肯定不能直接喝的，但浪费了又实在可惜。',
    choices: [
      { tag: 'safe', label: '煮沸消毒', preview: '净水 +15', effects: { res: { water: 15 } } },
      { tag: 'balanced', label: '活性炭过滤', preview: '支付 20 废料 → 净水 +70', cost: { scrap: 20 }, effects: { res: { water: 70 } } },
      { tag: 'bold', label: '抽干重渗', preview: '净水 +30，全局产出 +22%（150 秒）', effects: { res: { water: 30 }, buffs: [{ stat: 'prod', mult: 1.22, sec: 150 }] } },
    ],
  },
  {
    id: 'radio_song', title: '深夜点歌台', icon: '🎵',
    text: '午夜时分，一个沙哑的嗓音突然出现在公共频道里：「这里是废土点歌台，还活着的幸存者，报上你们的频率。」',
    choices: [
      { tag: 'safe', label: '静静收听', preview: '全局产出 +14%（240 秒）', effects: { buffs: [{ stat: 'prod', mult: 1.14, sec: 240 }] } },
      { tag: 'balanced', label: '点播一首', preview: '支付 15 废料 → 全局产出 +30%（240 秒）', cost: { scrap: 15 }, effects: { buffs: [{ stat: 'prod', mult: 1.3, sec: 240 }] } },
      { tag: 'bold', label: '通宵联播', preview: '支付 20 食物 → 全局产出 +45%、掉落 +20%（300 秒）', cost: { food: 20 }, effects: { buffs: [{ stat: 'prod', mult: 1.45, sec: 300 }, { stat: 'loot', mult: 1.2, sec: 300 }] } },
    ],
  },
  {
    id: 'wandering_medic', title: '流浪军医', icon: '🩺',
    text: '一位背着铝箱的流浪军医路过安全屋，箱子上贴满了褪色的十字贴纸与防咬胶带。他说自己不要钱，只要一个能歇脚包扎的地方。',
    choices: [
      { tag: 'safe', label: '接受义诊', preview: '休整时间 -50%（240 秒）', effects: { buffs: [{ stat: 'rest', mult: 0.5, sec: 240 }] } },
      { tag: 'balanced', label: '赠送物资', preview: '支付 20 净水 → 获得 1 件精良装备', cost: { water: 20 }, effects: { item: { quality: 1 } } },
      { tag: 'bold', label: '换购急救箱', preview: '支付 45 废料 → 获得 1 件稀有装备，休整时间 -30%（240 秒）', cost: { scrap: 45 }, effects: { item: { quality: 2 }, buffs: [{ stat: 'rest', mult: 0.7, sec: 240 }] } },
    ],
  },
  {
    id: 'vending_machine', title: '便利店售货机', icon: '🥤',
    text: '便利店废墟里一台外壳锈穿的自动售货机居然还亮着待机灯。投币口被泥沙堵住了，但里面似乎还卡着几罐没掉下来的存货，一旁倒着具疯咬丧尸。',
    choices: [
      { tag: 'safe', label: '投币试运气', preview: '支付 10 废料 → 食物 +40、净水 +40', cost: { scrap: 10 }, effects: { res: { food: 40, water: 40 } } },
      { tag: 'balanced', label: '拆下压缩机', preview: '废料 +30，掉落 +15%（150 秒）', effects: { res: { scrap: 30 }, buffs: [{ stat: 'loot', mult: 1.15, sec: 150 }] } },
      { tag: 'bold', label: '整机拖走', preview: '废料 +65，食物 -10（最低保留 0）', effects: { res: { scrap: 65, food: -10 } } },
    ],
  },
  {
    id: 'airdrop', title: '军用空投', icon: '🪂',
    text: '三顶降落伞挂在远处的枯树与废弃路牌上，伞绳下吊着带军用编号的货箱。周围已经能看见其他幸存者留下的脚印和拖拽痕迹。',
    choices: [
      { tag: 'safe', label: '标记坐标', preview: '废料 +35', effects: { res: { scrap: 35 } } },
      { tag: 'balanced', label: '稳步搜索', preview: '废料 +50，掉落 +15%（180 秒）', effects: { res: { scrap: 50 }, buffs: [{ stat: 'loot', mult: 1.15, sec: 180 }] } },
      { tag: 'bold', label: '全速争夺', preview: '支付 25 食物 → 获得 1 件稀有装备，废料 +45', cost: { food: 25 }, effects: { item: { quality: 2 }, res: { scrap: 45 } } },
    ],
  },
  {
    id: 'cipher_broadcast', title: '加密无线电广播', icon: '🔐',
    text: '一个没有呼号的频率正在循环播报数字串，节奏规整得不像人工。安全屋里的旧收音机自动把内容录了下来。',
    choices: [
      { tag: 'safe', label: '归档信号', preview: '废料 +30', effects: { res: { scrap: 30 } } },
      { tag: 'balanced', label: '尝试破译', preview: '支付 30 废料 → 全局产出 +25%（300 秒）', cost: { scrap: 30 }, effects: { buffs: [{ stat: 'prod', mult: 1.25, sec: 300 }] } },
      { tag: 'bold', label: '逆向追踪', preview: '支付 30 净水 → 获得 1 件稀有装备，掉落 +25%（180 秒）', cost: { water: 30 }, effects: { item: { quality: 2 }, buffs: [{ stat: 'loot', mult: 1.25, sec: 180 }] } },
    ],
  },
  {
    id: 'scavenger_fest', title: '安全屋篝火集会', icon: '🔥',
    text: '附近的几支幸存者小队约在废弃加油站办篝火晚会，邀请营地派人参加。听说会交换尸潮情报，也会交换不少好东西。',
    choices: [
      { tag: 'safe', label: '埋头干活', preview: '废料 +40', effects: { res: { scrap: 40 } } },
      { tag: 'balanced', label: '分享情报', preview: '掉落 +25%（300 秒）', effects: { buffs: [{ stat: 'loot', mult: 1.25, sec: 300 }] } },
      { tag: 'bold', label: '举办篝火晚会', preview: '支付 40 食物 → 全局产出 +35%（360 秒）、休整时间 -30%（360 秒）', cost: { food: 40 }, effects: { buffs: [{ stat: 'prod', mult: 1.35, sec: 360 }, { stat: 'rest', mult: 0.7, sec: 360 }] } },
    ],
  },
  {
    id: 'rogue_cleaner', title: '防暴盾尸遗留弹药', icon: '🔫',
    text: '一具倒在警车旁的防暴盾尸腰间还挂着没开封的弹药包，车厢后备箱里似乎也锁着东西。得赶在别的拾荒者或尸群围上来之前动手。',
    choices: [
      { tag: 'safe', label: '绕道而行', preview: '废料 +20', effects: { res: { scrap: 20 } } },
      { tag: 'balanced', label: '设陷阱拆解', preview: '支付 25 废料 → 废料 +80，掉落 +12%（150 秒）', cost: { scrap: 25 }, effects: { res: { scrap: 80 }, buffs: [{ stat: 'loot', mult: 1.12, sec: 150 }] } },
      { tag: 'bold', label: '正面拆解', preview: '支付 15 食物 → 获得 1 件稀有装备', cost: { food: 15 }, effects: { item: { quality: 2 } } },
    ],
  },
];

export const EVENT_MAP = Object.fromEntries(EVENTS.map(e => [e.id, e]));
