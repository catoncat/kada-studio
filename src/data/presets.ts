export interface PresetCategory {
  id: string;
  name: string;
  english?: string;
}

export interface StylePreset {
  id: string;
  name: string;
  category: string;
  prompt?: string;
}

export const PRESET_CATEGORIES: PresetCategory[] = [
  {
    "id": "style",
    "name": "风格",
    "english": "风格"
  },
  {
    "id": "scene",
    "name": "室内场景",
    "english": "室内场景"
  },
  {
    "id": "category-1777189365146",
    "name": "室外场景",
    "english": "室外场景"
  },
  {
    "id": "category-1777190236731",
    "name": "著名地标",
    "english": "著名地标"
  },
  {
    "id": "category-1777192250064",
    "name": "城市街道",
    "english": "城市街道"
  },
  {
    "id": "category-1777193683554",
    "name": "光影布光方案",
    "english": "光影布光方案"
  },
  {
    "id": "category-1777194232202",
    "name": "镜头与拍摄手法",
    "english": "镜头与拍摄手法"
  },
  {
    "id": "category-1777194678489",
    "name": "画面质感与影调",
    "english": "画面质感与影调"
  },
  {
    "id": "category-1777195076105",
    "name": "氛围与情绪基调",
    "english": "氛围与情绪基调"
  },
  {
    "id": "category-1777195621969",
    "name": "模特表情",
    "english": "模特表情"
  },
  {
    "id": "category-1777195924978",
    "name": "姿势",
    "english": "姿势"
  },
  {
    "id": "category-1777196680186",
    "name": "景别",
    "english": "景别"
  },
  {
    "id": "category-1777196974111",
    "name": "产品部位",
    "english": "产品部位"
  },
  {
    "id": "category-1777197254708",
    "name": "拍摄角度",
    "english": "拍摄角度"
  },
  {
    "id": "category-1777339074905",
    "name": "构图",
    "english": "构图"
  },
  {
    "id": "category-1777339390623",
    "name": "配色",
    "english": "配色"
  },
  {
    "id": "category-1777339694657",
    "name": "人种",
    "english": "人种"
  },
  {
    "id": "category-1777340003088",
    "name": "模特身材",
    "english": "模特身材"
  },
  {
    "id": "category-1777340340618",
    "name": "女性发型",
    "english": "女性发型"
  },
  {
    "id": "category-studio",
    "name": "影楼精修",
    "english": "影楼精修"
  },
  {
    "id": "category-1777340606209",
    "name": "男性发型",
    "english": "男性发型"
  },
  {
    "id": "category-1777340913415",
    "name": "媒体平台风格",
    "english": "媒体平台风格"
  },
  {
    "id": "category-1777341213345",
    "name": "摄影师风格",
    "english": "摄影师风格"
  },
  {
    "id": "category-1777345957288",
    "name": "元素迁移",
    "english": "元素迁移"
  },
  {
    "id": "category-1777512043033",
    "name": "自用",
    "english": "自用"
  },
  {
    "id": "custom",
    "name": "custom",
    "english": "custom"
  },
  {
    "id": "换脸",
    "name": "换脸",
    "english": "换脸"
  },
  {
    "id": "high-frequency",
    "name": "高频需求",
    "english": "高频需求"
  },
  {
    "id": "ecommerce",
    "name": "电商场景",
    "english": "电商场景"
  },
  {
    "id": "creative",
    "name": "创意场景",
    "english": "创意场景"
  },
  {
    "id": "category-359f4ca7-7cf9-4297-8703-4822271342a5",
    "name": "追光",
    "english": "追光"
  },
  {
    "id": "category-514c0262-1f9f-4a88-817d-e74d79a40356",
    "name": "追色",
    "english": "追色"
  },
  {
    "id": "category-13675f02-a7cd-4c5b-aa3b-eeb077d60c41",
    "name": "拖影",
    "english": "拖影"
  },
  {
    "id": "category-97669f3b-f5bc-4580-98a8-63fb7de9c8c1",
    "name": "追光追色",
    "english": "category-97669f3b-f5bc-4580-98a8-63fb7de9c8c1"
  }
];

export const GLOBAL_PRESETS: StylePreset[] = [
  {
    "id": "cinematic-green",
    "name": "电影质感绿色调",
    "category": "style"
  },
  {
    "id": "character-blend",
    "name": "提示词溶图预设",
    "category": "style"
  },
  {
    "id": "color-match",
    "name": "图片追色预设",
    "category": "style"
  },
  {
    "id": "nine-grid",
    "name": "九宫格分镜头预设",
    "category": "style"
  },
  {
    "id": "cinematic",
    "name": "街头奢华",
    "category": "style"
  },
  {
    "id": "portrait",
    "name": "老钱风",
    "category": "style"
  },
  {
    "id": "street",
    "name": "高奢风",
    "category": "style"
  },
  {
    "id": "minimalist",
    "name": "极简主义",
    "category": "style"
  },
  {
    "id": "vintage",
    "name": "先锋前卫",
    "category": "style"
  },
  {
    "id": "editorial",
    "name": "轻奢高定",
    "category": "style"
  },
  {
    "id": "documentary",
    "name": "复古经典",
    "category": "style"
  },
  {
    "id": "fine-art",
    "name": "自然森系",
    "category": "style"
  },
  {
    "id": "fashion",
    "name": "工业风潮",
    "category": "style"
  },
  {
    "id": "luxury",
    "name": "文艺胶片",
    "category": "style"
  },
  {
    "id": "cyberpunk",
    "name": "赛博朋克",
    "category": "style"
  },
  {
    "id": "vaporwave",
    "name": "宅寂风",
    "category": "style"
  },
  {
    "id": "dark-moody",
    "name": "美式复古",
    "category": "style"
  },
  {
    "id": "bright-airy",
    "name": "法式优雅",
    "category": "style"
  },
  {
    "id": "golden-hour",
    "name": "日式清新",
    "category": "style"
  },
  {
    "id": "noir",
    "name": "波西米亚风",
    "category": "style"
  },
  {
    "id": "impressionist",
    "name": "极简运动风",
    "category": "style"
  },
  {
    "id": "hyperreal",
    "name": "复古学院风",
    "category": "style"
  },
  {
    "id": "studio",
    "name": "纯白无缝影棚",
    "category": "scene"
  },
  {
    "id": "outdoor",
    "name": "纯灰无缝影棚",
    "category": "scene"
  },
  {
    "id": "urban",
    "name": "极简肌理影棚",
    "category": "scene"
  },
  {
    "id": "nature",
    "name": "棚内定制主题置景",
    "category": "scene"
  },
  {
    "id": "indoor",
    "name": "棚内光影艺术空间",
    "category": "scene"
  },
  {
    "id": "cafe",
    "name": "宅寂风家居棚景",
    "category": "scene"
  },
  {
    "id": "rooftop",
    "name": "极简家居棚景",
    "category": "scene"
  },
  {
    "id": "forest",
    "name": "高端星级酒店公区",
    "category": "scene"
  },
  {
    "id": "beach",
    "name": "星级酒店套房",
    "category": "scene"
  },
  {
    "id": "mountain",
    "name": "私人会所空间",
    "category": "scene"
  },
  {
    "id": "desert",
    "name": "工业风LOFT空间",
    "category": "scene"
  },
  {
    "id": "garden",
    "name": "废弃工厂室内空间",
    "category": "scene"
  },
  {
    "id": "studio-white",
    "name": "白棚背景",
    "category": "scene"
  },
  {
    "id": "studio-gray",
    "name": "灰棚背景",
    "category": "scene"
  },
  {
    "id": "preset-1777188035435",
    "name": "都市职场风",
    "category": "style"
  },
  {
    "id": "preset-1777188054428",
    "name": "度假休闲风",
    "category": "style"
  },
  {
    "id": "preset-1777188071664",
    "name": "暗黑哥特风",
    "category": "style"
  },
  {
    "id": "preset-1777188119525",
    "name": "新中式风",
    "category": "style"
  },
  {
    "id": "preset-1777188837502",
    "name": "文创园区室内空间",
    "category": "scene"
  },
  {
    "id": "preset-1777188861634",
    "name": "艺术展馆美术馆画廊空间",
    "category": "scene"
  },
  {
    "id": "preset-1777188876629",
    "name": "公共图书馆",
    "category": "scene"
  },
  {
    "id": "preset-1777188888219",
    "name": "独立书店",
    "category": "scene"
  },
  {
    "id": "preset-1777188910027",
    "name": "室内恒温泳池",
    "category": "scene"
  },
  {
    "id": "preset-1777188936400",
    "name": "别墅私人泳池",
    "category": "scene"
  },
  {
    "id": "preset-1777188954366",
    "name": "水疗空间",
    "category": "scene"
  },
  {
    "id": "preset-1777188972999",
    "name": "室内马术场馆",
    "category": "scene"
  },
  {
    "id": "preset-1777188992147",
    "name": "高尔夫球会会所",
    "category": "scene"
  },
  {
    "id": "preset-1777189015694",
    "name": "室内网球场",
    "category": "scene"
  },
  {
    "id": "preset-1777189034843",
    "name": "咖啡馆室内空间",
    "category": "scene"
  },
  {
    "id": "preset-1777189144425",
    "name": "买手店室内空间",
    "category": "scene"
  },
  {
    "id": "preset-1777189165527",
    "name": "复古洋房室内空间",
    "category": "scene"
  },
  {
    "id": "preset-1777189204203",
    "name": "民国建筑室内空间",
    "category": "scene"
  },
  {
    "id": "preset-1777189330812",
    "name": "新中式宅院室内空间",
    "category": "scene"
  },
  {
    "id": "preset-1777189350018",
    "name": "网红文创复合空间",
    "category": "scene"
  },
  {
    "id": "preset-1777189417081",
    "name": "荒漠戈壁",
    "category": "category-1777189365146"
  },
  {
    "id": "preset-1777189431115",
    "name": "沙漠场景",
    "category": "category-1777189365146"
  },
  {
    "id": "preset-1777189452160",
    "name": "城市CBD商务区",
    "category": "category-1777189365146"
  },
  {
    "id": "preset-1777189467146",
    "name": "潮流文创街区",
    "category": "category-1777189365146"
  },
  {
    "id": "preset-1777189486988",
    "name": "网红潮街",
    "category": "category-1777189365146"
  },
  {
    "id": "preset-1777189502253",
    "name": "涂鸦墙街区",
    "category": "category-1777189365146"
  },
  {
    "id": "preset-1777189516879",
    "name": "专业滑板场",
    "category": "category-1777189365146"
  },
  {
    "id": "preset-1777189533396",
    "name": "复古洋房街区",
    "category": "category-1777189365146"
  },
  {
    "id": "preset-1777189552801",
    "name": "民国建筑老街",
    "category": "category-1777189365146"
  },
  {
    "id": "preset-1777189570622",
    "name": "岭南骑楼街区",
    "category": "category-1777189365146"
  },
  {
    "id": "preset-1777189588434",
    "name": "城市高空天台",
    "category": "category-1777189365146"
  },
  {
    "id": "preset-1777189604708",
    "name": "屋顶停机坪",
    "category": "category-1777189365146"
  },
  {
    "id": "preset-1777189617837",
    "name": "地下停车场",
    "category": "category-1777189365146"
  },
  {
    "id": "preset-1777189631096",
    "name": "城市隧道",
    "category": "category-1777189365146"
  },
  {
    "id": "preset-1777189649186",
    "name": "城市市政公园",
    "category": "category-1777189365146"
  },
  {
    "id": "preset-1777189665650",
    "name": "开阔草坪",
    "category": "category-1777189365146"
  },
  {
    "id": "preset-1777189681288",
    "name": "湖畔绿地",
    "category": "category-1777189365146"
  },
  {
    "id": "preset-1777189692011",
    "name": "森林公园",
    "category": "category-1777189365146"
  },
  {
    "id": "preset-1777189711517",
    "name": "林间秘境",
    "category": "category-1777189365146"
  },
  {
    "id": "preset-1777189735735",
    "name": "天然竹海",
    "category": "category-1777189365146"
  },
  {
    "id": "preset-1777189753502",
    "name": "溪流林间",
    "category": "category-1777189365146"
  },
  {
    "id": "preset-1777189770402",
    "name": "海滨沙滩",
    "category": "category-1777189365146"
  },
  {
    "id": "preset-1777189785689",
    "name": "礁石海岸",
    "category": "category-1777189365146"
  },
  {
    "id": "preset-1777189802572",
    "name": "沿海公路",
    "category": "category-1777189365146"
  },
  {
    "id": "preset-1777189819731",
    "name": "天然草原",
    "category": "category-1777189365146"
  },
  {
    "id": "preset-1777189833868",
    "name": "狂野公路",
    "category": "category-1777189365146"
  },
  {
    "id": "preset-1777189856633",
    "name": "无人区地貌",
    "category": "category-1777189365146"
  },
  {
    "id": "preset-1777189878111",
    "name": "山间公路",
    "category": "category-1777189365146"
  },
  {
    "id": "preset-1777189898606",
    "name": "山野营地",
    "category": "category-1777189365146"
  },
  {
    "id": "preset-1777189919465",
    "name": "湖岸线",
    "category": "category-1777189365146"
  },
  {
    "id": "preset-1777189936117",
    "name": "雪山场地",
    "category": "category-1777189365146"
  },
  {
    "id": "preset-1777189997688",
    "name": "户外滑雪场",
    "category": "category-1777189365146"
  },
  {
    "id": "preset-1777190010459",
    "name": "近郊雪地",
    "category": "category-1777189365146"
  },
  {
    "id": "preset-1777190025059",
    "name": "田园农场",
    "category": "category-1777189365146"
  },
  {
    "id": "preset-1777190037362",
    "name": "麦田",
    "category": "category-1777189365146"
  },
  {
    "id": "preset-1777190052096",
    "name": "稻田",
    "category": "category-1777189365146"
  },
  {
    "id": "preset-1777190070673",
    "name": "四季花海",
    "category": "category-1777189365146"
  },
  {
    "id": "preset-1777190082179",
    "name": "茶园",
    "category": "category-1777189365146"
  },
  {
    "id": "preset-1777190094236",
    "name": "果园",
    "category": "category-1777189365146"
  },
  {
    "id": "preset-1777190114432",
    "name": "户外高尔夫球场",
    "category": "category-1777189365146"
  },
  {
    "id": "preset-1777190127351",
    "name": "户外马术场",
    "category": "category-1777189365146"
  },
  {
    "id": "preset-1777190139834",
    "name": "户外网球场",
    "category": "category-1777189365146"
  },
  {
    "id": "preset-1777190155352",
    "name": "房车营地",
    "category": "category-1777189365146"
  },
  {
    "id": "preset-1777190175208",
    "name": "盘山公路",
    "category": "category-1777189365146"
  },
  {
    "id": "preset-1777190190550",
    "name": "夜市商圈",
    "category": "category-1777189365146"
  },
  {
    "id": "preset-1777190210169",
    "name": "夜间霓虹街区",
    "category": "category-1777189365146"
  },
  {
    "id": "preset-1777190226494",
    "name": "城市夜景地标",
    "category": "category-1777189365146"
  },
  {
    "id": "preset-1777190258358",
    "name": "中国-故宫",
    "category": "category-1777190236731"
  },
  {
    "id": "preset-1777190272471",
    "name": "中国-长城",
    "category": "category-1777190236731"
  },
  {
    "id": "preset-1777190286043",
    "name": "中国-兵马俑",
    "category": "category-1777190236731"
  },
  {
    "id": "preset-1777190300794",
    "name": "中国-黄山",
    "category": "category-1777190236731"
  },
  {
    "id": "preset-1777190313025",
    "name": "中国-西湖",
    "category": "category-1777190236731"
  },
  {
    "id": "preset-1777190334198",
    "name": "中国-九寨沟",
    "category": "category-1777190236731"
  },
  {
    "id": "preset-1777190346113",
    "name": "中国-张家界",
    "category": "category-1777190236731"
  },
  {
    "id": "preset-1777190365684",
    "name": "中国-敦煌莫高窟",
    "category": "category-1777190236731"
  },
  {
    "id": "preset-1777190379639",
    "name": "中国-乐山大佛",
    "category": "category-1777190236731"
  },
  {
    "id": "preset-1777190405826",
    "name": "捷克-布拉格查理大桥",
    "category": "category-1777190236731"
  },
  {
    "id": "preset-1777190425609",
    "name": "埃及-埃及金字塔",
    "category": "category-1777190236731"
  },
  {
    "id": "preset-1777190440892",
    "name": "法国-凡尔赛宫",
    "category": "category-1777190236731"
  },
  {
    "id": "preset-1777190482348",
    "name": "法国-巴黎卢浮宫",
    "category": "category-1777190236731"
  },
  {
    "id": "preset-1777190504849",
    "name": "法国-埃菲尔铁塔",
    "category": "category-1777190236731"
  },
  {
    "id": "preset-1777190520700",
    "name": "法国-圣米歇尔山",
    "category": "category-1777190236731"
  },
  {
    "id": "preset-1777190550150",
    "name": "法国-普罗旺斯薰衣草田",
    "category": "category-1777190236731"
  },
  {
    "id": "preset-1777190576125",
    "name": "法国-戛纳电影宫",
    "category": "category-1777190236731"
  },
  {
    "id": "preset-1777190592133",
    "name": "法国-尼斯天使湾",
    "category": "category-1777190236731"
  },
  {
    "id": "preset-1777190711795",
    "name": "法国-香波尔城堡",
    "category": "category-1777190236731"
  },
  {
    "id": "preset-1777190727830",
    "name": "法国-里昂老城",
    "category": "category-1777190236731"
  },
  {
    "id": "preset-1777190746400",
    "name": "法国-波尔多酒庄",
    "category": "category-1777190236731"
  },
  {
    "id": "preset-1777190780685",
    "name": "德国-柏林勃兰登堡门",
    "category": "category-1777190236731"
  },
  {
    "id": "preset-1777190814561",
    "name": "希腊-圣托里尼蓝顶教堂",
    "category": "category-1777190236731"
  },
  {
    "id": "preset-1777190830254",
    "name": "希腊-雅典卫城",
    "category": "category-1777190236731"
  },
  {
    "id": "preset-1777190849221",
    "name": "冰岛-冰岛蓝湖",
    "category": "category-1777190236731"
  },
  {
    "id": "preset-1777190868840",
    "name": "印度-泰姬陵",
    "category": "category-1777190236731"
  },
  {
    "id": "preset-1777190899894",
    "name": "意大利-佛罗伦萨圣母百花教堂",
    "category": "category-1777190236731"
  },
  {
    "id": "preset-1777190913995",
    "name": "意大利-威尼斯大运河",
    "category": "category-1777190236731"
  },
  {
    "id": "preset-1777190931873",
    "name": "意大利-圣马可广场",
    "category": "category-1777190236731"
  },
  {
    "id": "preset-1777190950761",
    "name": "意大利-罗马斗兽场",
    "category": "category-1777190236731"
  },
  {
    "id": "preset-1777190975541",
    "name": "意大利-比萨斜塔",
    "category": "category-1777190236731"
  },
  {
    "id": "preset-1777190988641",
    "name": "意大利-米兰大教堂",
    "category": "category-1777190236731"
  },
  {
    "id": "preset-1777191010488",
    "name": "意大利-庞贝古城",
    "category": "category-1777190236731"
  },
  {
    "id": "preset-1777191030914",
    "name": "意大利-阿马尔菲海岸",
    "category": "category-1777190236731"
  },
  {
    "id": "preset-1777191069707",
    "name": "意大利-科莫湖",
    "category": "category-1777190236731"
  },
  {
    "id": "preset-1777191114785",
    "name": "意大利-西西里岛埃特纳火山",
    "category": "category-1777190236731"
  },
  {
    "id": "preset-1777191125665",
    "name": "日本-富士山",
    "category": "category-1777190236731"
  },
  {
    "id": "preset-1777191139078",
    "name": "日本-东京塔",
    "category": "category-1777190236731"
  },
  {
    "id": "preset-1777191152742",
    "name": "日本-浅草寺",
    "category": "category-1777190236731"
  },
  {
    "id": "preset-1777191189356",
    "name": "日本-京都清水寺",
    "category": "category-1777190236731"
  },
  {
    "id": "preset-1777191204864",
    "name": "日本-大阪城",
    "category": "category-1777190236731"
  },
  {
    "id": "preset-1777191235542",
    "name": "日本-奈良公园",
    "category": "category-1777190236731"
  },
  {
    "id": "preset-1777191254272",
    "name": "日本-北海道小樽运河",
    "category": "category-1777190236731"
  },
  {
    "id": "preset-1777191281166",
    "name": "日本-冲绳美丽海水族馆",
    "category": "category-1777190236731"
  },
  {
    "id": "preset-1777191333411",
    "name": "日本-东京涩谷十字路口",
    "category": "category-1777190236731"
  },
  {
    "id": "preset-1777191359127",
    "name": "日本-京都伏见稻荷大社",
    "category": "category-1777190236731"
  },
  {
    "id": "preset-1777191405129",
    "name": "约旦-约旦佩特拉古城",
    "category": "category-1777190236731"
  },
  {
    "id": "preset-1777191433682",
    "name": "马尔代夫-马尔代夫海滩",
    "category": "category-1777190236731"
  },
  {
    "id": "preset-1777191465420",
    "name": "秘鲁-秘鲁马丘比丘",
    "category": "category-1777190236731"
  },
  {
    "id": "preset-1777191487282",
    "name": "俄罗斯-莫斯科克里姆林宫",
    "category": "category-1777190236731"
  },
  {
    "id": "preset-1777191524877",
    "name": "俄罗斯-圣巴索大教堂",
    "category": "category-1777190236731"
  },
  {
    "id": "preset-1777191569380",
    "name": "俄罗斯-莫斯科红场",
    "category": "category-1777190236731"
  },
  {
    "id": "preset-1777191595742",
    "name": "俄罗斯-冬宫博物馆",
    "category": "category-1777190236731"
  },
  {
    "id": "preset-1777191630774",
    "name": "俄罗斯-圣彼得堡彼得霍夫宫",
    "category": "category-1777190236731"
  },
  {
    "id": "preset-1777191654146",
    "name": "俄罗斯-贝加尔湖",
    "category": "category-1777190236731"
  },
  {
    "id": "preset-1777191675404",
    "name": "俄罗斯-圣彼得堡滴血大教堂",
    "category": "category-1777190236731"
  },
  {
    "id": "preset-1777191711121",
    "name": "俄罗斯-索契奥林匹克公园",
    "category": "category-1777190236731"
  },
  {
    "id": "preset-1777191804420",
    "name": "俄罗斯-喀山大教堂",
    "category": "category-1777190236731"
  },
  {
    "id": "preset-1777191829504",
    "name": "俄罗斯-圣彼得堡涅瓦河",
    "category": "category-1777190236731"
  },
  {
    "id": "preset-1777191846192",
    "name": "南美洲-亚马逊河",
    "category": "category-1777190236731"
  },
  {
    "id": "preset-1777191876764",
    "name": "南美洲-亚马逊雨林",
    "category": "category-1777190236731"
  },
  {
    "id": "preset-1777191903104",
    "name": "西班牙-圣家堂",
    "category": "category-1777190236731"
  },
  {
    "id": "preset-1777191922836",
    "name": "瑞士-瑞士阿尔卑斯山",
    "category": "category-1777190236731"
  },
  {
    "id": "preset-1777191944977",
    "name": "坦桑尼亚-塞伦盖蒂大草原",
    "category": "category-1777190236731"
  },
  {
    "id": "preset-1777191970222",
    "name": "土耳其-圣索菲亚大教堂",
    "category": "category-1777190236731"
  },
  {
    "id": "preset-1777191989182",
    "name": "阿联酋-迪拜哈利法塔",
    "category": "category-1777190236731"
  },
  {
    "id": "preset-1777192012335",
    "name": "阿联酋-迪拜帆船酒店",
    "category": "category-1777190236731"
  },
  {
    "id": "preset-1777192031554",
    "name": "英国-伦敦塔桥",
    "category": "category-1777190236731"
  },
  {
    "id": "preset-1777192049297",
    "name": "美国-大峡谷",
    "category": "category-1777190236731"
  },
  {
    "id": "preset-1777192065604",
    "name": "美国-拉斯维加斯大道",
    "category": "category-1777190236731"
  },
  {
    "id": "preset-1777192082362",
    "name": "美国-纽约时代广场",
    "category": "category-1777190236731"
  },
  {
    "id": "preset-1777192102108",
    "name": "美国-旧金山金门大桥",
    "category": "category-1777190236731"
  },
  {
    "id": "preset-1777192115988",
    "name": "美国-自由女神像",
    "category": "category-1777190236731"
  },
  {
    "id": "preset-1777192130401",
    "name": "美国-好莱坞星光大道",
    "category": "category-1777190236731"
  },
  {
    "id": "preset-1777192145524",
    "name": "美国-黄石国家公园",
    "category": "category-1777190236731"
  },
  {
    "id": "preset-1777192160252",
    "name": "美国-白宫",
    "category": "category-1777190236731"
  },
  {
    "id": "preset-1777192173292",
    "name": "美国-总统山",
    "category": "category-1777190236731"
  },
  {
    "id": "preset-1777192189164",
    "name": "美国-迈阿密海滩",
    "category": "category-1777190236731"
  },
  {
    "id": "preset-1777192214914",
    "name": "梵蒂冈-圣彼得大教堂",
    "category": "category-1777190236731"
  },
  {
    "id": "preset-1777192232407",
    "name": "赞比亚-维多利亚瀑布",
    "category": "category-1777190236731"
  },
  {
    "id": "preset-1777192291077",
    "name": "中国-上海法租界",
    "category": "category-1777192250064"
  },
  {
    "id": "preset-1777192308086",
    "name": "中国-北京胡同",
    "category": "category-1777192250064"
  },
  {
    "id": "preset-1777192321507",
    "name": "中国-香港旺角",
    "category": "category-1777192250064"
  },
  {
    "id": "preset-1777192340255",
    "name": "中国-成都太古里",
    "category": "category-1777192250064"
  },
  {
    "id": "preset-1777192361389",
    "name": "中国-重庆解放碑",
    "category": "category-1777192250064"
  },
  {
    "id": "preset-1777192391522",
    "name": "法国-巴黎香榭丽舍大道",
    "category": "category-1777192250064"
  },
  {
    "id": "preset-1777192458526",
    "name": "法国-巴黎蒙特高地",
    "category": "category-1777192250064"
  },
  {
    "id": "preset-1777192483252",
    "name": "英国-伦敦牛津街",
    "category": "category-1777192250064"
  },
  {
    "id": "preset-1777192560880",
    "name": "英国-伦敦摄政街",
    "category": "category-1777192250064"
  },
  {
    "id": "preset-1777192590481",
    "name": "美国-纽约第五大道",
    "category": "category-1777192250064"
  },
  {
    "id": "preset-1777192617349",
    "name": "美国-纽约百老汇",
    "category": "category-1777192250064"
  },
  {
    "id": "preset-1777192637410",
    "name": "日本-东京银座",
    "category": "category-1777192250064"
  },
  {
    "id": "preset-1777192656923",
    "name": "日本-东京原宿",
    "category": "category-1777192250064"
  },
  {
    "id": "preset-1777192675785",
    "name": "韩国-首尔明洞",
    "category": "category-1777192250064"
  },
  {
    "id": "preset-1777192702372",
    "name": "韩国-首尔宏大",
    "category": "category-1777192250064"
  },
  {
    "id": "preset-1777192720084",
    "name": "意大利-罗马可索尔大道",
    "category": "category-1777192250064"
  },
  {
    "id": "preset-1777192749665",
    "name": "意大利-米兰蒙特拿破仑大街",
    "category": "category-1777192250064"
  },
  {
    "id": "preset-1777192787847",
    "name": "西班牙-巴塞罗那兰布拉大道",
    "category": "category-1777192250064"
  },
  {
    "id": "preset-1777192816393",
    "name": "德国-柏林菩提树下大街",
    "category": "category-1777192250064"
  },
  {
    "id": "preset-1777192835281",
    "name": "荷兰-阿姆斯特丹运河带",
    "category": "category-1777192250064"
  },
  {
    "id": "preset-1777192854205",
    "name": "俄罗斯-莫斯科阿尔巴特街",
    "category": "category-1777192250064"
  },
  {
    "id": "preset-1777192880644",
    "name": "土耳其-伊斯坦布尔独立大街",
    "category": "category-1777192250064"
  },
  {
    "id": "preset-1777192902300",
    "name": "泰国-曼谷考山路",
    "category": "category-1777192250064"
  },
  {
    "id": "preset-1777192917976",
    "name": "新加坡-乌节路",
    "category": "category-1777192250064"
  },
  {
    "id": "preset-1777192943761",
    "name": "澳大利亚-墨尔本涂鸦巷",
    "category": "category-1777192250064"
  },
  {
    "id": "preset-1777192967129",
    "name": "加拿大-多伦多皇后西街",
    "category": "category-1777192250064"
  },
  {
    "id": "preset-1777192991604",
    "name": "巴西-里约热内卢科帕卡巴纳",
    "category": "category-1777192250064"
  },
  {
    "id": "preset-1777193063294",
    "name": "阿根廷-布宜诺斯艾利斯卡米尼托",
    "category": "category-1777192250064"
  },
  {
    "id": "preset-1777193086144",
    "name": "墨西哥-墨西哥城改革大道",
    "category": "category-1777192250064"
  },
  {
    "id": "preset-1777193108624",
    "name": "埃及-开罗哈利利市场",
    "category": "category-1777192250064"
  },
  {
    "id": "preset-1777193134520",
    "name": "南非-开普敦长街",
    "category": "category-1777192250064"
  },
  {
    "id": "preset-1777193178123",
    "name": "印度-孟买海军大道",
    "category": "category-1777192250064"
  },
  {
    "id": "preset-1777193201154",
    "name": "越南-河内三十六行街",
    "category": "category-1777192250064"
  },
  {
    "id": "preset-1777193250051",
    "name": "马来西亚-吉隆坡阿罗街",
    "category": "category-1777192250064"
  },
  {
    "id": "preset-1777193284873",
    "name": "阿联酋-迪拜谢赫扎耶德路",
    "category": "category-1777192250064"
  },
  {
    "id": "preset-1777193311031",
    "name": "瑞士-苏黎世班霍夫大街",
    "category": "category-1777192250064"
  },
  {
    "id": "preset-1777193338799",
    "name": "瑞典-斯德哥尔摩皇后大街",
    "category": "category-1777192250064"
  },
  {
    "id": "preset-1777193360031",
    "name": "丹麦-哥本哈根斯特罗格",
    "category": "category-1777192250064"
  },
  {
    "id": "preset-1777193385703",
    "name": "比利时-布鲁塞尔大广场",
    "category": "category-1777192250064"
  },
  {
    "id": "preset-1777193405184",
    "name": "葡萄牙-里斯本奥古斯塔街",
    "category": "category-1777192250064"
  },
  {
    "id": "preset-1777193430513",
    "name": "希腊-雅典普拉卡",
    "category": "category-1777192250064"
  },
  {
    "id": "preset-1777193454106",
    "name": "匈牙利-布达佩斯瓦茨街",
    "category": "category-1777192250064"
  },
  {
    "id": "preset-1777193483480",
    "name": "奥地利-维也纳格拉本大街",
    "category": "category-1777192250064"
  },
  {
    "id": "preset-1777193513901",
    "name": "波兰-华沙老城市场",
    "category": "category-1777192250064"
  },
  {
    "id": "preset-1777193539700",
    "name": "爱尔兰-都柏林格拉夫顿街",
    "category": "category-1777192250064"
  },
  {
    "id": "preset-1777193560648",
    "name": "挪威-奥斯陆卡尔约翰大街",
    "category": "category-1777192250064"
  },
  {
    "id": "preset-1777193586396",
    "name": "芬兰-赫尔辛基亚历山大街",
    "category": "category-1777192250064"
  },
  {
    "id": "preset-1777193605061",
    "name": "新西兰-奥克兰皇后街",
    "category": "category-1777192250064"
  },
  {
    "id": "preset-1777193634341",
    "name": "智利-圣地亚哥阿胡马达大道",
    "category": "category-1777192250064"
  },
  {
    "id": "preset-1777193655726",
    "name": "哥伦比亚-波哥大第七大道",
    "category": "category-1777192250064"
  },
  {
    "id": "preset-1777193715031",
    "name": "影棚柔光箱布光",
    "category": "category-1777193683554"
  },
  {
    "id": "preset-1777193734317",
    "name": "轮布朗戏剧光",
    "category": "category-1777193683554"
  },
  {
    "id": "preset-1777193748854",
    "name": "逆光轮廓光",
    "category": "category-1777193683554"
  },
  {
    "id": "preset-1777193773118",
    "name": "窗边自然光",
    "category": "category-1777193683554"
  },
  {
    "id": "preset-1777193802910",
    "name": "硬广戏剧布光",
    "category": "category-1777193683554"
  },
  {
    "id": "preset-1777193823990",
    "name": "阴天漫射柔光",
    "category": "category-1777193683554"
  },
  {
    "id": "preset-1777193841632",
    "name": "日落黄金时刻光",
    "category": "category-1777193683554"
  },
  {
    "id": "preset-1777193861476",
    "name": "霓虹氛围光",
    "category": "category-1777193683554"
  },
  {
    "id": "preset-1777193881692",
    "name": "顶光柔光布光",
    "category": "category-1777193683554"
  },
  {
    "id": "preset-1777193899085",
    "name": "测光立体布光",
    "category": "category-1777193683554"
  },
  {
    "id": "preset-1777193927757",
    "name": "环形补光布光",
    "category": "category-1777193683554"
  },
  {
    "id": "preset-1777193945294",
    "name": "清晨柔光",
    "category": "category-1777193683554"
  },
  {
    "id": "preset-1777193963112",
    "name": "夜景街灯环境光",
    "category": "category-1777193683554"
  },
  {
    "id": "preset-1777193992496",
    "name": "影棚硬光聚光布光",
    "category": "category-1777193683554"
  },
  {
    "id": "preset-1777194011177",
    "name": "环境反射补光",
    "category": "category-1777193683554"
  },
  {
    "id": "preset-1777194127610",
    "name": "电影级柔光布光",
    "category": "category-1777193683554"
  },
  {
    "id": "preset-1777194149091",
    "name": "高对比度剪影布光",
    "category": "category-1777193683554"
  },
  {
    "id": "preset-1777194172859",
    "name": "彩色滤镜艺术布光",
    "category": "category-1777193683554"
  },
  {
    "id": "preset-1777194189811",
    "name": "自然光斑艺术布光",
    "category": "category-1777193683554"
  },
  {
    "id": "preset-1777194217160",
    "name": "极简点光源布光",
    "category": "category-1777193683554"
  },
  {
    "id": "preset-1777194268301",
    "name": "中景平拍标准构图",
    "category": "category-1777194232202"
  },
  {
    "id": "preset-1777194288029",
    "name": "浅景深大光圈虚化",
    "category": "category-1777194232202"
  },
  {
    "id": "preset-1777194310489",
    "name": "广角纵深感拍摄",
    "category": "category-1777194232202"
  },
  {
    "id": "preset-1777194335552",
    "name": "长焦空间压缩感",
    "category": "category-1777194232202"
  },
  {
    "id": "preset-1777194362615",
    "name": "移轴镜头拍摄",
    "category": "category-1777194232202"
  },
  {
    "id": "preset-1777194384307",
    "name": "慢门动态模糊拍摄",
    "category": "category-1777194232202"
  },
  {
    "id": "preset-1777194396800",
    "name": "固定机位平稳构图",
    "category": "category-1777194232202"
  },
  {
    "id": "preset-1777194414354",
    "name": "俯拍全景构图",
    "category": "category-1777194232202"
  },
  {
    "id": "preset-1777194429483",
    "name": "俯拍大气感构图",
    "category": "category-1777194232202"
  },
  {
    "id": "preset-1777194449988",
    "name": "微距质感拍摄",
    "category": "category-1777194232202"
  },
  {
    "id": "preset-1777194472047",
    "name": "85mm定焦商业拍摄",
    "category": "category-1777194232202"
  },
  {
    "id": "preset-1777194491141",
    "name": "35mm人文广角拍摄",
    "category": "category-1777194232202"
  },
  {
    "id": "preset-1777194509159",
    "name": "小光圈全景深拍摄",
    "category": "category-1777194232202"
  },
  {
    "id": "preset-1777194527460",
    "name": "手持跟拍动感拍摄",
    "category": "category-1777194232202"
  },
  {
    "id": "preset-1777194546075",
    "name": "对称式构图拍摄",
    "category": "category-1777194232202"
  },
  {
    "id": "preset-1777194573898",
    "name": "鱼眼镜头拍摄",
    "category": "category-1777194232202"
  },
  {
    "id": "preset-1777194598312",
    "name": "双重曝光拍摄",
    "category": "category-1777194232202"
  },
  {
    "id": "preset-1777194614386",
    "name": "高速连拍冻结",
    "category": "category-1777194232202"
  },
  {
    "id": "preset-1777194648251",
    "name": "移轴微缩景观拍摄",
    "category": "category-1777194232202"
  },
  {
    "id": "preset-1777194666363",
    "name": "红外摄影风格",
    "category": "category-1777194232202"
  },
  {
    "id": "preset-1777194701366",
    "name": "高清商业级质感",
    "category": "category-1777194678489"
  },
  {
    "id": "preset-1777194714741",
    "name": "胶片颗粒质感",
    "category": "category-1777194678489"
  },
  {
    "id": "preset-1777194735207",
    "name": "哑光高级灰影调",
    "category": "category-1777194678489"
  },
  {
    "id": "preset-1777194752490",
    "name": "高对比度黑白影调",
    "category": "category-1777194678489"
  },
  {
    "id": "preset-1777194771595",
    "name": "清新明亮高调",
    "category": "category-1777194678489"
  },
  {
    "id": "preset-1777194794150",
    "name": "暗调氛围感影调",
    "category": "category-1777194678489"
  },
  {
    "id": "preset-1777194810101",
    "name": "HDR高动态范围",
    "category": "category-1777194678489"
  },
  {
    "id": "preset-1777194831340",
    "name": "低饱和莫兰迪影调",
    "category": "category-1777194678489"
  },
  {
    "id": "preset-1777194846250",
    "name": "高饱和浓郁色彩",
    "category": "category-1777194678489"
  },
  {
    "id": "preset-1777194862509",
    "name": "通透空气感质感",
    "category": "category-1777194678489"
  },
  {
    "id": "preset-1777194877546",
    "name": "电影级色彩分级",
    "category": "category-1777194678489"
  },
  {
    "id": "preset-1777194901523",
    "name": "金属光泽质感",
    "category": "category-1777194678489"
  },
  {
    "id": "preset-1777194913342",
    "name": "哑光磨砂质感",
    "category": "category-1777194678489"
  },
  {
    "id": "preset-1777194941539",
    "name": "纪实原生质感",
    "category": "category-1777194678489"
  },
  {
    "id": "preset-1777194956835",
    "name": "超写实高清质感",
    "category": "category-1777194678489"
  },
  {
    "id": "preset-1777194975000",
    "name": "复古宝丽来影调",
    "category": "category-1777194678489"
  },
  {
    "id": "preset-1777195000430",
    "name": "杂志封面影调",
    "category": "category-1777194678489"
  },
  {
    "id": "preset-1777195015185",
    "name": "冷调极简影调",
    "category": "category-1777194678489"
  },
  {
    "id": "preset-1777195036918",
    "name": "温暖胶片影调",
    "category": "category-1777194678489"
  },
  {
    "id": "preset-1777195058967",
    "name": "高对比艺术影调",
    "category": "category-1777194678489"
  },
  {
    "id": "preset-1777195095054",
    "name": "高级静谧感",
    "category": "category-1777195076105"
  },
  {
    "id": "preset-1777195106656",
    "name": "都市松弛感",
    "category": "category-1777195076105"
  },
  {
    "id": "preset-1777195121038",
    "name": "先锋叛逆感",
    "category": "category-1777195076105"
  },
  {
    "id": "preset-1777195135095",
    "name": "复古怀旧感",
    "category": "category-1777195076105"
  },
  {
    "id": "preset-1777195153206",
    "name": "自然治愈感",
    "category": "category-1777195076105"
  },
  {
    "id": "preset-1777195169180",
    "name": "轻奢优雅感",
    "category": "category-1777195076105"
  },
  {
    "id": "preset-1777195181437",
    "name": "工业冷冽感",
    "category": "category-1777195076105"
  },
  {
    "id": "preset-1777195192491",
    "name": "未来科技感",
    "category": "category-1777195076105"
  },
  {
    "id": "preset-1777195205902",
    "name": "文艺慵懒感",
    "category": "category-1777195076105"
  },
  {
    "id": "preset-1777195227540",
    "name": "热烈氛围感",
    "category": "category-1777195076105"
  },
  {
    "id": "preset-1777195243445",
    "name": "冷清疏离感",
    "category": "category-1777195076105"
  },
  {
    "id": "preset-1777195256815",
    "name": "温暖治愈感",
    "category": "category-1777195076105"
  },
  {
    "id": "preset-1777195271932",
    "name": "摩登潮流感",
    "category": "category-1777195076105"
  },
  {
    "id": "preset-1777195287831",
    "name": "沉浸高级感",
    "category": "category-1777195076105"
  },
  {
    "id": "preset-1777195313282",
    "name": "随性自由感",
    "category": "category-1777195076105"
  },
  {
    "id": "preset-1777195328364",
    "name": "都市活力感",
    "category": "category-1777195076105"
  },
  {
    "id": "preset-1777195351825",
    "name": "纯净治愈感",
    "category": "category-1777195076105"
  },
  {
    "id": "preset-1777195365515",
    "name": "复古优雅感",
    "category": "category-1777195076105"
  },
  {
    "id": "preset-1777195376674",
    "name": "前卫实验感",
    "category": "category-1777195076105"
  },
  {
    "id": "preset-1777195393341",
    "name": "极简冷冽感",
    "category": "category-1777195076105"
  },
  {
    "id": "preset-1777195648229",
    "name": "高冷疏离",
    "category": "category-1777195621969"
  },
  {
    "id": "preset-1777195659722",
    "name": "甜美微笑",
    "category": "category-1777195621969"
  },
  {
    "id": "preset-1777195677199",
    "name": "慵懒随性",
    "category": "category-1777195621969"
  },
  {
    "id": "preset-1777195692427",
    "name": "坚定自信",
    "category": "category-1777195621969"
  },
  {
    "id": "preset-1777195713882",
    "name": "忧郁深邃",
    "category": "category-1777195621969"
  },
  {
    "id": "preset-1777195723921",
    "name": "俏皮可爱",
    "category": "category-1777195621969"
  },
  {
    "id": "preset-1777195735263",
    "name": "优雅从容",
    "category": "category-1777195621969"
  },
  {
    "id": "preset-1777195759805",
    "name": "叛逆不羁",
    "category": "category-1777195621969"
  },
  {
    "id": "preset-1777195774145",
    "name": "纯真无邪",
    "category": "category-1777195621969"
  },
  {
    "id": "preset-1777195785775",
    "name": "成熟干练",
    "category": "category-1777195621969"
  },
  {
    "id": "preset-1777195798211",
    "name": "惊艳迷人",
    "category": "category-1777195621969"
  },
  {
    "id": "preset-1777195815433",
    "name": "沉思专注",
    "category": "category-1777195621969"
  },
  {
    "id": "preset-1777195824875",
    "name": "活力四射",
    "category": "category-1777195621969"
  },
  {
    "id": "preset-1777195837810",
    "name": "神秘莫测",
    "category": "category-1777195621969"
  },
  {
    "id": "preset-1777195853185",
    "name": "温柔知性",
    "category": "category-1777195621969"
  },
  {
    "id": "preset-1777195865443",
    "name": "霸气侧漏",
    "category": "category-1777195621969"
  },
  {
    "id": "preset-1777195878698",
    "name": "羞涩内敛",
    "category": "category-1777195621969"
  },
  {
    "id": "preset-1777195890178",
    "name": "狂野奔放",
    "category": "category-1777195621969"
  },
  {
    "id": "preset-1777195900310",
    "name": "搞怪有趣",
    "category": "category-1777195621969"
  },
  {
    "id": "preset-1777195916781",
    "name": "忧伤感怀",
    "category": "category-1777195621969"
  },
  {
    "id": "preset-1777195946609",
    "name": "自然行走动态",
    "category": "category-1777195924978"
  },
  {
    "id": "preset-1777195963644",
    "name": "不经意回眸",
    "category": "category-1777195924978"
  },
  {
    "id": "preset-1777195980098",
    "name": "互动式自然姿态",
    "category": "category-1777195924978"
  },
  {
    "id": "preset-1777195995536",
    "name": "静止中的微动",
    "category": "category-1777195924978"
  },
  {
    "id": "preset-1777196013424",
    "name": "靠墙随性姿态",
    "category": "category-1777195924978"
  },
  {
    "id": "preset-1777196033844",
    "name": "坐姿自然舒展",
    "category": "category-1777195924978"
  },
  {
    "id": "preset-1777196045539",
    "name": "手部自然动作",
    "category": "category-1777195924978"
  },
  {
    "id": "preset-1777196058068",
    "name": "双手插兜",
    "category": "category-1777195924978"
  },
  {
    "id": "preset-1777196070441",
    "name": "曲线抓拍",
    "category": "category-1777195924978"
  },
  {
    "id": "preset-1777196087317",
    "name": "侧身回眸",
    "category": "category-1777195924978"
  },
  {
    "id": "preset-1777196105524",
    "name": "随意依靠",
    "category": "category-1777195924978"
  },
  {
    "id": "preset-1777196116024",
    "name": "走动抓拍",
    "category": "category-1777195924978"
  },
  {
    "id": "preset-1777196126587",
    "name": "整理衣领",
    "category": "category-1777195924978"
  },
  {
    "id": "preset-1777196138508",
    "name": "抬头仰望",
    "category": "category-1777195924978"
  },
  {
    "id": "preset-1777196150932",
    "name": "交叉双臂",
    "category": "category-1777195924978"
  },
  {
    "id": "preset-1777196162287",
    "name": "漫步姿态",
    "category": "category-1777195924978"
  },
  {
    "id": "preset-1777196177396",
    "name": "测身站立",
    "category": "category-1777195924978"
  },
  {
    "id": "preset-1777196195423",
    "name": "随意坐姿",
    "category": "category-1777195924978"
  },
  {
    "id": "preset-1777196216128",
    "name": "测靠栏杆",
    "category": "category-1777195924978"
  },
  {
    "id": "preset-1777196228569",
    "name": "漫步回眸",
    "category": "category-1777195924978"
  },
  {
    "id": "preset-1777196241801",
    "name": "整理发丝",
    "category": "category-1777195924978"
  },
  {
    "id": "preset-1777196252841",
    "name": "依靠树干",
    "category": "category-1777195924978"
  },
  {
    "id": "preset-1777196264980",
    "name": "随性蹲姿",
    "category": "category-1777195924978"
  },
  {
    "id": "preset-1777196288303",
    "name": "扶墙侧立",
    "category": "category-1777195924978"
  },
  {
    "id": "preset-1777196302155",
    "name": "整理袖口",
    "category": "category-1777195924978"
  },
  {
    "id": "preset-1777196316115",
    "name": "漫步沉思",
    "category": "category-1777195924978"
  },
  {
    "id": "preset-1777196329574",
    "name": "随性叉腰",
    "category": "category-1777195924978"
  },
  {
    "id": "preset-1777196341424",
    "name": "依靠桌边",
    "category": "category-1777195924978"
  },
  {
    "id": "preset-1777196352747",
    "name": "整理领口",
    "category": "category-1777195924978"
  },
  {
    "id": "preset-1777196364818",
    "name": "漫步微笑",
    "category": "category-1777195924978"
  },
  {
    "id": "preset-1777196380179",
    "name": "随性站立",
    "category": "category-1777195924978"
  },
  {
    "id": "preset-1777196390833",
    "name": "依靠窗台",
    "category": "category-1777195924978"
  },
  {
    "id": "preset-1777196400838",
    "name": "整理下摆",
    "category": "category-1777195924978"
  },
  {
    "id": "preset-1777196414503",
    "name": "漫步远眺",
    "category": "category-1777195924978"
  },
  {
    "id": "preset-1777196426528",
    "name": "随性靠墙",
    "category": "category-1777195924978"
  },
  {
    "id": "preset-1777196440020",
    "name": "依靠门框",
    "category": "category-1777195924978"
  },
  {
    "id": "preset-1777196451520",
    "name": "整理包袋",
    "category": "category-1777195924978"
  },
  {
    "id": "preset-1777196465446",
    "name": "漫步低头",
    "category": "category-1777195924978"
  },
  {
    "id": "preset-1777196482735",
    "name": "随性坐姿",
    "category": "category-1777195924978"
  },
  {
    "id": "preset-1777196526151",
    "name": "倚靠椅背",
    "category": "category-1777195924978"
  },
  {
    "id": "preset-1777196537345",
    "name": "整理饰品",
    "category": "category-1777195924978"
  },
  {
    "id": "preset-1777196549778",
    "name": "漫步侧身",
    "category": "category-1777195924978"
  },
  {
    "id": "preset-1777196570713",
    "name": "随性倚靠",
    "category": "category-1777195924978"
  },
  {
    "id": "preset-1777196582466",
    "name": "倚靠墙角",
    "category": "category-1777195924978"
  },
  {
    "id": "preset-1777196600369",
    "name": "整理衣角",
    "category": "category-1777195924978"
  },
  {
    "id": "preset-1777196613862",
    "name": "漫步抬头",
    "category": "category-1777195924978"
  },
  {
    "id": "preset-1777196626443",
    "name": "随性靠窗",
    "category": "category-1777195924978"
  },
  {
    "id": "preset-1777196642285",
    "name": "倚靠柜边",
    "category": "category-1777195924978"
  },
  {
    "id": "preset-1777196655672",
    "name": "整理裙摆",
    "category": "category-1777195924978"
  },
  {
    "id": "preset-1777196667698",
    "name": "漫步转身",
    "category": "category-1777195924978"
  },
  {
    "id": "preset-1777196691126",
    "name": "大远景",
    "category": "category-1777196680186"
  },
  {
    "id": "preset-1777196701953",
    "name": "全景",
    "category": "category-1777196680186"
  },
  {
    "id": "preset-1777196713650",
    "name": "中景",
    "category": "category-1777196680186"
  },
  {
    "id": "preset-1777196723938",
    "name": "近景",
    "category": "category-1777196680186"
  },
  {
    "id": "preset-1777196731836",
    "name": "大特写",
    "category": "category-1777196680186"
  },
  {
    "id": "preset-1777196740778",
    "name": "特写",
    "category": "category-1777196680186"
  },
  {
    "id": "preset-1777196750606",
    "name": "半身像",
    "category": "category-1777196680186"
  },
  {
    "id": "preset-1777196761480",
    "name": "全身像",
    "category": "category-1777196680186"
  },
  {
    "id": "preset-1777196774118",
    "name": "远景",
    "category": "category-1777196680186"
  },
  {
    "id": "preset-1777196787683",
    "name": "细节特写",
    "category": "category-1777196680186"
  },
  {
    "id": "preset-1777196803585",
    "name": "局部特写",
    "category": "category-1777196680186"
  },
  {
    "id": "preset-1777196817225",
    "name": "人像特写",
    "category": "category-1777196680186"
  },
  {
    "id": "preset-1777196829246",
    "name": "全身特写",
    "category": "category-1777196680186"
  },
  {
    "id": "preset-1777196868304",
    "name": "半身特写",
    "category": "category-1777196680186"
  },
  {
    "id": "preset-1777196877751",
    "name": "近景特写",
    "category": "category-1777196680186"
  },
  {
    "id": "preset-1777196891978",
    "name": "中景特写",
    "category": "category-1777196680186"
  },
  {
    "id": "preset-1777196915789",
    "name": "远景特写",
    "category": "category-1777196680186"
  },
  {
    "id": "preset-1777196936616",
    "name": "全景特写",
    "category": "category-1777196680186"
  },
  {
    "id": "preset-1777196950947",
    "name": "大远景特写",
    "category": "category-1777196680186"
  },
  {
    "id": "preset-1777196961108",
    "name": "大特写特写",
    "category": "category-1777196680186"
  },
  {
    "id": "preset-1777196995474",
    "name": "上衣特写",
    "category": "category-1777196974111"
  },
  {
    "id": "preset-1777197006217",
    "name": "袖子特写",
    "category": "category-1777196974111"
  },
  {
    "id": "preset-1777197017003",
    "name": "领口特写",
    "category": "category-1777196974111"
  },
  {
    "id": "preset-1777197026593",
    "name": "裤子特写",
    "category": "category-1777196974111"
  },
  {
    "id": "preset-1777197035888",
    "name": "裙摆特写",
    "category": "category-1777196974111"
  },
  {
    "id": "preset-1777197044612",
    "name": "口袋特写",
    "category": "category-1777196974111"
  },
  {
    "id": "preset-1777197062264",
    "name": "门襟特写",
    "category": "category-1777196974111"
  },
  {
    "id": "preset-1777197073657",
    "name": "纽扣特写",
    "category": "category-1777196974111"
  },
  {
    "id": "preset-1777197086273",
    "name": "拉链特写",
    "category": "category-1777196974111"
  },
  {
    "id": "preset-1777197097133",
    "name": "印花特写",
    "category": "category-1777196974111"
  },
  {
    "id": "preset-1777197107116",
    "name": "刺绣特写",
    "category": "category-1777196974111"
  },
  {
    "id": "preset-1777197123343",
    "name": "面料纹理特写",
    "category": "category-1777196974111"
  },
  {
    "id": "preset-1777197135119",
    "name": "腰部特写",
    "category": "category-1777196974111"
  },
  {
    "id": "preset-1777197150334",
    "name": "肩部特写",
    "category": "category-1777196974111"
  },
  {
    "id": "preset-1777197159961",
    "name": "下摆特写",
    "category": "category-1777196974111"
  },
  {
    "id": "preset-1777197170917",
    "name": "袖口特写",
    "category": "category-1777196974111"
  },
  {
    "id": "preset-1777197194885",
    "name": "缝线特写",
    "category": "category-1777196974111"
  },
  {
    "id": "preset-1777197206280",
    "name": "装饰物特写",
    "category": "category-1777196974111"
  },
  {
    "id": "preset-1777197216337",
    "name": "裤脚特写",
    "category": "category-1777196974111"
  },
  {
    "id": "preset-1777197229926",
    "name": "内衬特写",
    "category": "category-1777196974111"
  },
  {
    "id": "preset-1777197268007",
    "name": "航拍视角",
    "category": "category-1777197254708"
  },
  {
    "id": "preset-1777197278652",
    "name": "俯拍视角",
    "category": "category-1777197254708"
  },
  {
    "id": "preset-1777197287860",
    "name": "平拍视角",
    "category": "category-1777197254708"
  },
  {
    "id": "preset-1777197303735",
    "name": "仰拍视角",
    "category": "category-1777197254708"
  },
  {
    "id": "preset-1777197318194",
    "name": "侧拍视角",
    "category": "category-1777197254708"
  },
  {
    "id": "preset-1777197335173",
    "name": "背拍视角",
    "category": "category-1777197254708"
  },
  {
    "id": "preset-1777197344663",
    "name": "特写视角",
    "category": "category-1777197254708"
  },
  {
    "id": "preset-1777197360332",
    "name": "广角仰拍",
    "category": "category-1777197254708"
  },
  {
    "id": "preset-1777197373608",
    "name": "长焦平拍",
    "category": "category-1777197254708"
  },
  {
    "id": "preset-1777197384776",
    "name": "俯拍特写",
    "category": "category-1777197254708"
  },
  {
    "id": "preset-1777197399272",
    "name": "仰拍特写",
    "category": "category-1777197254708"
  },
  {
    "id": "preset-1777197412526",
    "name": "侧拍特写",
    "category": "category-1777197254708"
  },
  {
    "id": "preset-1777197426965",
    "name": "背拍特写",
    "category": "category-1777197254708"
  },
  {
    "id": "preset-1777197437009",
    "name": "广角平拍",
    "category": "category-1777197254708"
  },
  {
    "id": "preset-1777197449242",
    "name": "长焦仰拍",
    "category": "category-1777197254708"
  },
  {
    "id": "preset-1777197461065",
    "name": "俯拍中景",
    "category": "category-1777197254708"
  },
  {
    "id": "preset-1777197476444",
    "name": "仰拍中景",
    "category": "category-1777197254708"
  },
  {
    "id": "preset-1777197488765",
    "name": "侧拍中景",
    "category": "category-1777197254708"
  },
  {
    "id": "preset-1777197501002",
    "name": "背拍中景",
    "category": "category-1777197254708"
  },
  {
    "id": "preset-1777197513652",
    "name": "广角俯拍",
    "category": "category-1777197254708"
  },
  {
    "id": "preset-1777339097827",
    "name": "三分法构图",
    "category": "category-1777339074905"
  },
  {
    "id": "preset-1777339112933",
    "name": "中心构图",
    "category": "category-1777339074905"
  },
  {
    "id": "preset-1777339126553",
    "name": "框架构图",
    "category": "category-1777339074905"
  },
  {
    "id": "preset-1777339143427",
    "name": "引导性构图",
    "category": "category-1777339074905"
  },
  {
    "id": "preset-1777339156891",
    "name": "对称构图",
    "category": "category-1777339074905"
  },
  {
    "id": "preset-1777339170482",
    "name": "对角线构图",
    "category": "category-1777339074905"
  },
  {
    "id": "preset-1777339184693",
    "name": "留白构图",
    "category": "category-1777339074905"
  },
  {
    "id": "preset-1777339196816",
    "name": "几何图形构图",
    "category": "category-1777339074905"
  },
  {
    "id": "preset-1777339211785",
    "name": "透视构图",
    "category": "category-1777339074905"
  },
  {
    "id": "preset-1777339221469",
    "name": "极简构图",
    "category": "category-1777339074905"
  },
  {
    "id": "preset-1777339239399",
    "name": "S型构图",
    "category": "category-1777339074905"
  },
  {
    "id": "preset-1777339253847",
    "name": "三角形构图",
    "category": "category-1777339074905"
  },
  {
    "id": "preset-1777339271297",
    "name": "放射状构图",
    "category": "category-1777339074905"
  },
  {
    "id": "preset-1777339292607",
    "name": "对比构图",
    "category": "category-1777339074905"
  },
  {
    "id": "preset-1777339303791",
    "name": "虚实构图",
    "category": "category-1777339074905"
  },
  {
    "id": "preset-1777339319342",
    "name": "色彩构图",
    "category": "category-1777339074905"
  },
  {
    "id": "preset-1777339333528",
    "name": "重复构图",
    "category": "category-1777339074905"
  },
  {
    "id": "preset-1777339346015",
    "name": "剪影构图",
    "category": "category-1777339074905"
  },
  {
    "id": "preset-1777339359362",
    "name": "负空间构图",
    "category": "category-1777339074905"
  },
  {
    "id": "preset-1777339370745",
    "name": "局部构图",
    "category": "category-1777339074905"
  },
  {
    "id": "preset-1777339409953",
    "name": "莫兰迪色系",
    "category": "category-1777339390623"
  },
  {
    "id": "preset-1777339422709",
    "name": "极简黑白灰",
    "category": "category-1777339390623"
  },
  {
    "id": "preset-1777339434635",
    "name": "大地色系",
    "category": "category-1777339390623"
  },
  {
    "id": "preset-1777339450578",
    "name": "法式复古色",
    "category": "category-1777339390623"
  },
  {
    "id": "preset-1777339464618",
    "name": "日系清新色",
    "category": "category-1777339390623"
  },
  {
    "id": "preset-1777339475886",
    "name": "赛博朋克色",
    "category": "category-1777339390623"
  },
  {
    "id": "preset-1777339492199",
    "name": "轻奢香槟风",
    "category": "category-1777339390623"
  },
  {
    "id": "preset-1777339506303",
    "name": "高级冷灰调",
    "category": "category-1777339390623"
  },
  {
    "id": "preset-1777339521007",
    "name": "低保和度蓝调",
    "category": "category-1777339390623"
  },
  {
    "id": "preset-1777339534326",
    "name": "温暖焦糖色",
    "category": "category-1777339390623"
  },
  {
    "id": "preset-1777339550407",
    "name": "橄榄绿与米色",
    "category": "category-1777339390623"
  },
  {
    "id": "preset-1777339568682",
    "name": "勃艮第红与深灰",
    "category": "category-1777339390623"
  },
  {
    "id": "preset-1777339591101",
    "name": "海军蓝与纯白",
    "category": "category-1777339390623"
  },
  {
    "id": "preset-1777339603296",
    "name": "奶油色系",
    "category": "category-1777339390623"
  },
  {
    "id": "preset-1777339619123",
    "name": "森林绿与大地色",
    "category": "category-1777339390623"
  },
  {
    "id": "preset-1777339634657",
    "name": "薰衣草紫与灰",
    "category": "category-1777339390623"
  },
  {
    "id": "preset-1777339649567",
    "name": "珊瑚粉与浅灰",
    "category": "category-1777339390623"
  },
  {
    "id": "preset-1777339661874",
    "name": "极简米色与木色",
    "category": "category-1777339390623"
  },
  {
    "id": "preset-1777339675171",
    "name": "经典红白蓝",
    "category": "category-1777339390623"
  },
  {
    "id": "preset-1777339687545",
    "name": "柠檬黄与冷灰",
    "category": "category-1777339390623"
  },
  {
    "id": "preset-1777339711600",
    "name": "亚洲面孔",
    "category": "category-1777339694657"
  },
  {
    "id": "preset-1777339724677",
    "name": "高加索面孔",
    "category": "category-1777339694657"
  },
  {
    "id": "preset-1777339755526",
    "name": "非裔面孔",
    "category": "category-1777339694657"
  },
  {
    "id": "preset-1777339769053",
    "name": "拉丁裔面孔",
    "category": "category-1777339694657"
  },
  {
    "id": "preset-1777339781385",
    "name": "混血面孔",
    "category": "category-1777339694657"
  },
  {
    "id": "preset-1777339792371",
    "name": "北欧面孔",
    "category": "category-1777339694657"
  },
  {
    "id": "preset-1777339804354",
    "name": "东欧面孔",
    "category": "category-1777339694657"
  },
  {
    "id": "preset-1777339815191",
    "name": "地中海面孔",
    "category": "category-1777339694657"
  },
  {
    "id": "preset-1777339828944",
    "name": "中东面孔",
    "category": "category-1777339694657"
  },
  {
    "id": "preset-1777339841055",
    "name": "东南亚面孔",
    "category": "category-1777339694657"
  },
  {
    "id": "preset-1777339852188",
    "name": "南亚面孔",
    "category": "category-1777339694657"
  },
  {
    "id": "preset-1777339861768",
    "name": "大洋洲面孔",
    "category": "category-1777339694657"
  },
  {
    "id": "preset-1777339871366",
    "name": "北美面孔",
    "category": "category-1777339694657"
  },
  {
    "id": "preset-1777339882090",
    "name": "南美面孔",
    "category": "category-1777339694657"
  },
  {
    "id": "preset-1777339920474",
    "name": "非洲裔面孔",
    "category": "category-1777339694657"
  },
  {
    "id": "preset-1777339936317",
    "name": "混血面孔-亚欧",
    "category": "category-1777339694657"
  },
  {
    "id": "preset-1777339954158",
    "name": "混血面孔-亚非",
    "category": "category-1777339694657"
  },
  {
    "id": "preset-1777339969706",
    "name": "混血面孔-欧非",
    "category": "category-1777339694657"
  },
  {
    "id": "preset-1777339983131",
    "name": "混血面孔-拉丁",
    "category": "category-1777339694657"
  },
  {
    "id": "preset-1777339995224",
    "name": "混血面孔-其他",
    "category": "category-1777339694657"
  },
  {
    "id": "preset-1777340024177",
    "name": "超模9头身",
    "category": "category-1777340003088"
  },
  {
    "id": "preset-1777340043482",
    "name": "运动健美型",
    "category": "category-1777340003088"
  },
  {
    "id": "preset-1777340065806",
    "name": "纤细修长型",
    "category": "category-1777340003088"
  },
  {
    "id": "preset-1777340079219",
    "name": "沙漏型身材",
    "category": "category-1777340003088"
  },
  {
    "id": "preset-1777340103663",
    "name": "梨型身材",
    "category": "category-1777340003088"
  },
  {
    "id": "preset-1777340117074",
    "name": "苹果型身材",
    "category": "category-1777340003088"
  },
  {
    "id": "preset-1777340134349",
    "name": "高挑型身材",
    "category": "category-1777340003088"
  },
  {
    "id": "preset-1777340147586",
    "name": "肌肉型身材",
    "category": "category-1777340003088"
  },
  {
    "id": "preset-1777340160507",
    "name": "标准型身材",
    "category": "category-1777340003088"
  },
  {
    "id": "preset-1777340175039",
    "name": "大码模特-L",
    "category": "category-1777340003088"
  },
  {
    "id": "preset-1777340189341",
    "name": "大码模特-XL",
    "category": "category-1777340003088"
  },
  {
    "id": "preset-1777340202461",
    "name": "大码模特-XXL",
    "category": "category-1777340003088"
  },
  {
    "id": "preset-1777340221045",
    "name": "大码模特-XXXL",
    "category": "category-1777340003088"
  },
  {
    "id": "preset-1777340233597",
    "name": "大码模特-XXXXL",
    "category": "category-1777340003088"
  },
  {
    "id": "preset-1777340248049",
    "name": "娇小型身材",
    "category": "category-1777340003088"
  },
  {
    "id": "preset-1777340259619",
    "name": "宽肩型身材",
    "category": "category-1777340003088"
  },
  {
    "id": "preset-1777340290019",
    "name": "窄肩型身材",
    "category": "category-1777340003088"
  },
  {
    "id": "preset-1777340302094",
    "name": "长腿型身材",
    "category": "category-1777340003088"
  },
  {
    "id": "preset-1777340316056",
    "name": "丰满型身材",
    "category": "category-1777340003088"
  },
  {
    "id": "preset-1777340329353",
    "name": "精瘦型身材",
    "category": "category-1777340003088"
  },
  {
    "id": "preset-1777340362341",
    "name": "经典波波头",
    "category": "category-1777340340618"
  },
  {
    "id": "preset-1777340384306",
    "name": "长直发",
    "category": "category-1777340340618"
  },
  {
    "id": "preset-1777340402723",
    "name": "自然大波浪",
    "category": "category-1777340340618"
  },
  {
    "id": "preset-1777340417999",
    "name": "法式慵懒卷",
    "category": "category-1777340340618"
  },
  {
    "id": "preset-1777340430211",
    "name": "高马尾",
    "category": "category-1777340340618"
  },
  {
    "id": "preset-1777340439467",
    "name": "丸子头",
    "category": "category-1777340340618"
  },
  {
    "id": "preset-1777340449177",
    "name": "干练短发",
    "category": "category-1777340340618"
  },
  {
    "id": "preset-1777340459542",
    "name": "空气刘海",
    "category": "category-1777340340618"
  },
  {
    "id": "preset-1777340469661",
    "name": "法式卷发",
    "category": "category-1777340340618"
  },
  {
    "id": "preset-1777340482266",
    "name": "羊毛卷",
    "category": "category-1777340340618"
  },
  {
    "id": "preset-1777340493600",
    "name": "直发短发",
    "category": "category-1777340340618"
  },
  {
    "id": "preset-1777340502753",
    "name": "卷发短发",
    "category": "category-1777340340618"
  },
  {
    "id": "preset-1777340516747",
    "name": "编发造型",
    "category": "category-1777340340618"
  },
  {
    "id": "preset-1777340526264",
    "name": "马尾辫",
    "category": "category-1777340340618"
  },
  {
    "id": "preset-1777340539678",
    "name": "双马尾",
    "category": "category-1777340340618"
  },
  {
    "id": "preset-1777340548786",
    "name": "盘发",
    "category": "category-1777340340618"
  },
  {
    "id": "preset-1777340561890",
    "name": "半扎发",
    "category": "category-1777340340618"
  },
  {
    "id": "preset-1777340573061",
    "name": "侧分发",
    "category": "category-1777340340618"
  },
  {
    "id": "preset-1777340582690",
    "name": "中分发",
    "category": "category-1777340340618"
  },
  {
    "id": "preset-1777340598573",
    "name": "脏辫",
    "category": "category-1777340340618"
  },
  {
    "id": "preset-1777340620395",
    "name": "寸头",
    "category": "category-1777340606209"
  },
  {
    "id": "preset-1777340630297",
    "name": "背头",
    "category": "category-1777340606209"
  },
  {
    "id": "preset-1777340645152",
    "name": "侧分油头",
    "category": "category-1777340606209"
  },
  {
    "id": "preset-1777340656473",
    "name": "纹理短发",
    "category": "category-1777340606209"
  },
  {
    "id": "preset-1777340666025",
    "name": "飞机头",
    "category": "category-1777340606209"
  },
  {
    "id": "preset-1777340679517",
    "name": "韩式中分",
    "category": "category-1777340606209"
  },
  {
    "id": "preset-1777340697280",
    "name": "逗号刘海",
    "category": "category-1777340606209"
  },
  {
    "id": "preset-1777340710537",
    "name": "长发扎发",
    "category": "category-1777340606209"
  },
  {
    "id": "preset-1777340724354",
    "name": "卷发造型",
    "category": "category-1777340606209"
  },
  {
    "id": "preset-1777340742128",
    "name": "莫西干",
    "category": "category-1777340606209"
  },
  {
    "id": "preset-1777340754696",
    "name": "渐变短发",
    "category": "category-1777340606209"
  },
  {
    "id": "preset-1777340784828",
    "name": "凌乱感短发",
    "category": "category-1777340606209"
  },
  {
    "id": "preset-1777340804535",
    "name": "侧铲造型",
    "category": "category-1777340606209"
  },
  {
    "id": "preset-1777340814678",
    "name": "自然卷发",
    "category": "category-1777340606209"
  },
  {
    "id": "preset-1777340828836",
    "name": "长直发",
    "category": "category-1777340606209"
  },
  {
    "id": "preset-1777340841488",
    "name": "偏分短发",
    "category": "category-1777340606209"
  },
  {
    "id": "preset-1777340851801",
    "name": "中长发",
    "category": "category-1777340606209"
  },
  {
    "id": "preset-1777340863484",
    "name": "寸头渐变",
    "category": "category-1777340606209"
  },
  {
    "id": "preset-1777340874669",
    "name": "复古油头",
    "category": "category-1777340606209"
  },
  {
    "id": "preset-1777340887221",
    "name": "碎发短发",
    "category": "category-1777340606209"
  },
  {
    "id": "preset-1777340932150",
    "name": "pinterest审美",
    "category": "category-1777340913415"
  },
  {
    "id": "preset-1777340960291",
    "name": "Instagram风格",
    "category": "category-1777340913415"
  },
  {
    "id": "preset-1777340985045",
    "name": "小红书风格",
    "category": "category-1777340913415"
  },
  {
    "id": "preset-1777340993969",
    "name": "抖音风格",
    "category": "category-1777340913415"
  },
  {
    "id": "preset-1777341003750",
    "name": "买手自拍",
    "category": "category-1777340913415"
  },
  {
    "id": "preset-1777341013502",
    "name": "买手图",
    "category": "category-1777340913415"
  },
  {
    "id": "preset-1777341029099",
    "name": "电商详情页",
    "category": "category-1777340913415"
  },
  {
    "id": "preset-1777341048185",
    "name": "TikTok风格",
    "category": "category-1777340913415"
  },
  {
    "id": "preset-1777341056994",
    "name": "微博风格",
    "category": "category-1777340913415"
  },
  {
    "id": "preset-1777341073631",
    "name": "微信朋友圈风格",
    "category": "category-1777340913415"
  },
  {
    "id": "preset-1777341086707",
    "name": "视频号风格",
    "category": "category-1777340913415"
  },
  {
    "id": "preset-1777341102816",
    "name": "杂志大片风格",
    "category": "category-1777340913415"
  },
  {
    "id": "preset-1777341114347",
    "name": "街拍风格",
    "category": "category-1777340913415"
  },
  {
    "id": "preset-1777341127367",
    "name": "极简画册风格",
    "category": "category-1777340913415"
  },
  {
    "id": "preset-1777341140831",
    "name": "秀场后台风格",
    "category": "category-1777340913415"
  },
  {
    "id": "preset-1777341151517",
    "name": "电影感风格",
    "category": "category-1777340913415"
  },
  {
    "id": "preset-1777341165395",
    "name": "复古胶片风格",
    "category": "category-1777340913415"
  },
  {
    "id": "preset-1777341176619",
    "name": "极简电商风格",
    "category": "category-1777340913415"
  },
  {
    "id": "preset-1777341186786",
    "name": "直播间风格",
    "category": "category-1777340913415"
  },
  {
    "id": "preset-1777341201880",
    "name": "社交媒体广告风格",
    "category": "category-1777340913415"
  },
  {
    "id": "preset-1777341259587",
    "name": "Richard Avedon",
    "category": "category-1777341213345"
  },
  {
    "id": "preset-1777341281782",
    "name": "lrving Penn",
    "category": "category-1777341213345"
  },
  {
    "id": "preset-1777341297704",
    "name": "Mario Testino",
    "category": "category-1777341213345"
  },
  {
    "id": "preset-1777341312515",
    "name": "Steven Meisel",
    "category": "category-1777341213345"
  },
  {
    "id": "preset-1777341348939",
    "name": "Peter Lindbergh",
    "category": "category-1777341213345"
  },
  {
    "id": "preset-1777341379716",
    "name": "Mert & Marcus",
    "category": "category-1777341213345"
  },
  {
    "id": "preset-1777341394382",
    "name": "Tim walker",
    "category": "category-1777341213345"
  },
  {
    "id": "preset-1777341409054",
    "name": "Paolo Roversi",
    "category": "category-1777341213345"
  },
  {
    "id": "preset-1777341425491",
    "name": "Helmut Newton",
    "category": "category-1777341213345"
  },
  {
    "id": "preset-1777341438864",
    "name": "Nick Knight",
    "category": "category-1777341213345"
  },
  {
    "id": "preset-1777341455944",
    "name": "Patrick Demarchelier",
    "category": "category-1777341213345"
  },
  {
    "id": "preset-1777341487698",
    "name": "Inez & Vinoodh",
    "category": "category-1777341213345"
  },
  {
    "id": "preset-1777341510107",
    "name": "Annie Leibovitz",
    "category": "category-1777341213345"
  },
  {
    "id": "preset-1777341524426",
    "name": "Bruce Weber",
    "category": "category-1777341213345"
  },
  {
    "id": "preset-1777341539727",
    "name": "Guy Bourdin",
    "category": "category-1777341213345"
  },
  {
    "id": "preset-1777341560415",
    "name": "Herb Ritts",
    "category": "category-1777341213345"
  },
  {
    "id": "preset-1777341581932",
    "name": "Craig McDean",
    "category": "category-1777341213345"
  },
  {
    "id": "preset-1777341597283",
    "name": "Juergen Teller",
    "category": "category-1777341213345"
  },
  {
    "id": "preset-1777341616485",
    "name": "Ellen von Unwerth",
    "category": "category-1777341213345"
  },
  {
    "id": "preset-1777341632404",
    "name": "Glen Luchford",
    "category": "category-1777341213345"
  },
  {
    "id": "preset-1777341648467",
    "name": "Mario Sorrenti",
    "category": "category-1777341213345"
  },
  {
    "id": "preset-1777341665744",
    "name": "Sarah  Moon",
    "category": "category-1777341213345"
  },
  {
    "id": "preset-1777341687700",
    "name": "Terry Richardson",
    "category": "category-1777341213345"
  },
  {
    "id": "preset-1777341706061",
    "name": "Alasdair McLellan",
    "category": "category-1777341213345"
  },
  {
    "id": "preset-1777341728505",
    "name": "Harley  Weir",
    "category": "category-1777341213345"
  },
  {
    "id": "preset-1777341750892",
    "name": "Tyler Mitchell",
    "category": "category-1777341213345"
  },
  {
    "id": "preset-1777341766454",
    "name": "Cass Bird",
    "category": "category-1777341213345"
  },
  {
    "id": "preset-1777341782930",
    "name": "Mikael Jansson",
    "category": "category-1777341213345"
  },
  {
    "id": "preset-1777341807215",
    "name": "Daniel  Jackson",
    "category": "category-1777341213345"
  },
  {
    "id": "preset-1777341821188",
    "name": "Josh Olins",
    "category": "category-1777341213345"
  },
  {
    "id": "preset-1777341837890",
    "name": "Lachlan Bailey",
    "category": "category-1777341213345"
  },
  {
    "id": "preset-1777341856084",
    "name": "Christian MacDonald",
    "category": "category-1777341213345"
  },
  {
    "id": "preset-1777341873818",
    "name": "Collier Schorr",
    "category": "category-1777341213345"
  },
  {
    "id": "preset-1777341899525",
    "name": "Elizaveta Porodina",
    "category": "category-1777341213345"
  },
  {
    "id": "preset-1777341916359",
    "name": "Txema Yeste",
    "category": "category-1777341213345"
  },
  {
    "id": "preset-1777341969827",
    "name": "Solve Sundsbo",
    "category": "category-1777341213345"
  },
  {
    "id": "preset-1777341985535",
    "name": "Raymond Meier",
    "category": "category-1777341213345"
  },
  {
    "id": "preset-1777341999348",
    "name": "Walter Chin",
    "category": "category-1777341213345"
  },
  {
    "id": "preset-1777342015635",
    "name": "Arthur Elgort",
    "category": "category-1777341213345"
  },
  {
    "id": "preset-1777342032493",
    "name": "Pamela  Hanson",
    "category": "category-1777341213345"
  },
  {
    "id": "preset-1777342070187",
    "name": "Max Vadukul",
    "category": "category-1777341213345"
  },
  {
    "id": "preset-1777342089751",
    "name": "Greg Kadel",
    "category": "category-1777341213345"
  },
  {
    "id": "preset-1777342118058",
    "name": "Jan  Welters",
    "category": "category-1777341213345"
  },
  {
    "id": "preset-1777342132694",
    "name": "Boo George",
    "category": "category-1777341213345"
  },
  {
    "id": "preset-1777342151617",
    "name": "Emma Summerton",
    "category": "category-1777341213345"
  },
  {
    "id": "preset-1777342167207",
    "name": "Marcus Ohlsson",
    "category": "category-1777341213345"
  },
  {
    "id": "preset-1777342181071",
    "name": "Ben Hassett",
    "category": "category-1777341213345"
  },
  {
    "id": "preset-1777342200663",
    "name": "Camilla Akrans",
    "category": "category-1777341213345"
  },
  {
    "id": "preset-1777342219050",
    "name": "Corinne Day",
    "category": "category-1777341213345"
  },
  {
    "id": "preset-1777342236016",
    "name": "David Sims",
    "category": "category-1777341213345"
  },
  {
    "id": "preset-1777346049383",
    "name": "妆容迁移",
    "category": "category-1777345957288"
  },
  {
    "id": "preset-1777346136124",
    "name": "发型迁移",
    "category": "category-1777345957288"
  },
  {
    "id": "preset-1777346218497",
    "name": "服装迁移",
    "category": "category-1777345957288"
  },
  {
    "id": "preset-1777346283799",
    "name": "背景迁移",
    "category": "category-1777345957288"
  },
  {
    "id": "preset-1777346332818",
    "name": "光影迁移",
    "category": "category-1777345957288"
  },
  {
    "id": "preset-1777346372217",
    "name": "配色迁移",
    "category": "category-1777345957288"
  },
  {
    "id": "preset-1777346422436",
    "name": "风格迁移",
    "category": "category-1777345957288"
  },
  {
    "id": "preset-1777512118152",
    "name": "九宫格",
    "category": "category-1777512043033"
  },
  {
    "id": "preset-1777513246864",
    "name": "三视图",
    "category": "category-1777512043033"
  },
  {
    "id": "preset-1777539144937",
    "name": "动作迁移",
    "category": "category-1777345957288"
  },
  {
    "id": "preset-1777606236757",
    "name": "溶图预设",
    "category": "category-1777345957288"
  },
  {
    "id": "studio-skin",
    "name": "皮肤精修",
    "category": "category-studio"
  },
  {
    "id": "studio-lighting",
    "name": "专业布光",
    "category": "category-studio"
  },
  {
    "id": "studio-color",
    "name": "肤色校正",
    "category": "category-studio"
  },
  {
    "id": "studio-retouch",
    "name": "人像精修",
    "category": "category-studio"
  },
  {
    "id": "studio-portrait",
    "name": "证件照处理",
    "category": "category-studio"
  },
  {
    "id": "studio-wedding",
    "name": "婚纱照精修",
    "category": "category-studio"
  },
  {
    "id": "studio-fashion",
    "name": "时尚写真",
    "category": "category-studio"
  },
  {
    "id": "preset-1776937743053",
    "name": "高清放大",
    "category": "custom"
  },
  {
    "id": "preset-1783840013897",
    "name": "换脸",
    "category": "换脸"
  },
  {
    "id": "preset-1783918123538",
    "name": "修眼神",
    "category": "custom"
  },
  {
    "id": "preset-1785917839198",
    "name": "溶图，使用参考图的服装，构图",
    "category": "custom"
  },
  {
    "id": "preset-1785987035520",
    "name": "一张图融合参考图",
    "category": "custom"
  },
  {
    "id": "preset-1786848207812",
    "name": "光影复刻",
    "category": "custom"
  },
  {
    "id": "preset-1787373335342",
    "name": "溶图1",
    "category": "custom"
  },
  {
    "id": "preset-1787567315790",
    "name": "复刻参考图",
    "category": "custom"
  },
  {
    "id": "preset-1787640773295",
    "name": "复刻参考图的光线光影",
    "category": "custom"
  },
  {
    "id": "preset-1787986453897",
    "name": "水下修改",
    "category": "custom"
  },
  {
    "id": "preset-1788766106199",
    "name": "溶图image2c专用",
    "category": "custom"
  },
  {
    "id": "preset-1789107453604",
    "name": "风格转换水彩画",
    "category": "custom"
  },
  {
    "id": "preset-1789380208762",
    "name": "色彩模拟",
    "category": "custom"
  },
  {
    "id": "preset-1789715311757",
    "name": "四宫格",
    "category": "custom"
  },
  {
    "id": "preset-8ef628b9-a762-4783-a229-47583b697b14",
    "name": "主页面门店冷色版",
    "category": "custom"
  },
  {
    "id": "preset-1784101029184",
    "name": "换脸",
    "category": "custom"
  },
  {
    "id": "preset-1784874775999",
    "name": "粉色花神1",
    "category": "custom"
  },
  {
    "id": "preset-1793063470397",
    "name": "复刻参考图的光线光影",
    "category": "category-359f4ca7-7cf9-4297-8703-4822271342a5"
  },
  {
    "id": "preset-1793501592798",
    "name": "追光追色",
    "category": "category-97669f3b-f5bc-4580-98a8-63fb7de9c8c1"
  },
  {
    "id": "preset-1793505340809",
    "name": "复刻参考图的风格",
    "category": "category-13675f02-a7cd-4c5b-aa3b-eeb077d60c41"
  },
  {
    "id": "preset-df5136a7-ed1d-451c-86b0-7e654bcb778c",
    "name": "追光追色3",
    "category": "category-97669f3b-f5bc-4580-98a8-63fb7de9c8c1"
  }
];

export function getPresetPrompt(preset: StylePreset): string {
  if (preset.prompt) return preset.prompt;
  return `${preset.name}风格，商业摄影级光影质感，细节丰富，色彩高级自然，皮肤纹理真实`;
}
