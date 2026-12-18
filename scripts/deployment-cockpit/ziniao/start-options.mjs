// https://open.ziniao.com/docSupport?docId=98 requires cookieTypeLoad=0.
export function startOptions(selector) {
  return {...selector, isHeadless:false, runMode:'1', isWebDriverReadOnlyMode:1,
    isWaitPluginUpdate:0, cookieTypeLoad:0, cookieTypeSave:0};
}
