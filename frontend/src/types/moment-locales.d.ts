/**
 * Moment's ES-module locale files (`moment/dist/locale/<id>.js`) ship without
 * types. They are imported only for their side effect of registering a locale
 * on the shared Moment instance (see `utils/momentLocales.ts`).
 */
declare module 'moment/dist/locale/*'
