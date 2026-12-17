// The page picker and widget iframe cannot inherit the app's Count CSS. Centre the
// pin on its anchor even when several digits widen it, and isolate it from page styles.
export const pinBox = 'position:absolute;transform:translate(-50%,-50%);display:flex;align-items:center;justify-content:center;box-sizing:border-box;min-width:20px;width:max-content;height:20px;padding:0 4px;border-radius:10px;color:#fff;font:600 11px/1 system-ui,sans-serif;font-variant-numeric:tabular-nums;letter-spacing:normal;pointer-events:none;box-shadow:0 1px 3px rgba(0,0,0,.3)';
export const pinValue = 'display:block;text-box:trim-both cap alphabetic';
