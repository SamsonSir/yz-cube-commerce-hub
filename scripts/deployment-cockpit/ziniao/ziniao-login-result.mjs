const failures = [
  ['company', /(?:公司|企业)(?:名(?:称)?)?(?:错误|有误|不正确|不存在)/, '请核对紫鸟「账号中心 → 企业登录」中的公司全称。'],
  ['credentials', /(?:用户名|账号|帐号)(?:或|和|或者)密码(?:错误|有误|不正确)/, '请核对紫鸟企业登录用户名及其对应的密码。'],
  ['username', /(?:用户名|账号|帐号)(?:错误|有误|不正确|不存在)/, '请使用紫鸟「账号中心 → 企业登录」列出的用户名。'],
  ['password', /^(?:登录)?密码(?:错误|有误|不正确)/, '紫鸟提示密码有误，请核对所填用户名对应的紫鸟密码。'],
  ['verification', /(?:需要|请先|请完成|未通过)(?:进行|完成)?(?:登录|登陆|设备|短信|二次|身份)验证|(?:设备|终端)(?:未授权|待授权)/, '紫鸟要求验证登录或设备。请由账号本人在紫鸟官方客户端完成验证。'],
  ['permission', /(?:未开通|未开启|未获得|缺少|没有|无)(?:.{0,12})(?:webdriver|自动化权限)|(?:webdriver|自动化权限)(?:.{0,8})(?:未开通|未开启|未授权)/i, '紫鸟未授权自动化登录。请公司紫鸟 BOSS主账号到「开放平台 → 开发者控制台 → 自动化/通讯录同步」核对 Webdriver 是否开启。若已开启，再核对该成员的「查看账号」权限和店铺分配。'],
  ['account_locked', /(?:账号|帐号|账户)(?:已被|被|已)?(?:锁定|禁用|冻结)/, '紫鸟提示账号已受限。请先由企业管理员查看账号状态。'],
  ['network', /网络(?:异常|错误|连接失败)|连接服务器超时/, '紫鸟提示网络连接异常，请检查公司服务器到紫鸟的连接。'],
];

export function safeCode(value) {
  return /^-?\d{1,10}$/.test(String(value)) ? String(value) : '未知';
}

export function browserListFailure(reply) {
  const code = safeCode(reply?.statusCode);
  if (code === '0') {
    return Array.isArray(reply.browserList) ? null : {
      code, reason:'invalid_list', message:'紫鸟返回成功，但响应中缺少店铺列表，两家店尚未连接。',
    };
  }
  // Vendor text can contain identifying data. Only return fixed, recognized explanations.
  const err = typeof reply?.err === 'string' ? reply.err.slice(0,512) : '';
  const matches = failures.filter(([, pattern]) => pattern.test(err));
  const [, , hint] = matches.length === 1 ? matches[0] : [];
  return {
    code,
    reason:matches.length === 1 ? matches[0][0] : 'unknown',
    message:`紫鸟未返回店铺列表（返回码 ${code}）。${hint || '具体原因暂未确认，请在紫鸟官方客户端查看本次登录提示。'}`,
  };
}
