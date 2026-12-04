# StreamFarm SDK для Node.js

[![npm](https://img.shields.io/npm/v/@streamfarm/sdk)](https://www.npmjs.com/package/@streamfarm/sdk)
[![CI](https://github.com/streamfarm/nodejs-sdk/actions/workflows/ci.yml/badge.svg)](https://github.com/streamfarm/nodejs-sdk/actions/workflows/ci.yml)

> **English.** The official Node.js/TypeScript client for the [StreamFarm public API](https://api.streamfarm.ru/api/public/v1/docs):
> streams, platforms, ads and the ad overlay, the unified chat with moderation, the studio's guests, statistics and billing.
> Typed from the API's OpenAPI document, no runtime dependencies, ESM and CommonJS, Node 20+ (also Bun, Deno, Cloudflare Workers).
> Retries, timeouts, pagination and a chat follower built in. The documentation below is in Russian; the code samples speak for themselves.

Библиотека для [публичного API StreamFarm](https://api.streamfarm.ru/api/public/v1/docs): трансляции, площадки, реклама и
её показ в эфире, единый чат с модерацией, гости студии, статистика и тариф — из вашей программы на Node.js или TypeScript.

- типы ответов и запросов — из OpenAPI-документа API, с описаниями полей в подсказках редактора;
- ни одной зависимости, ESM и CommonJS, Node 20+, а также Bun, Deno и Cloudflare Workers;
- повторы при сбоях и лимите запросов, тайм-ауты, отмена через `AbortSignal`;
- перебор страниц, слежение за чатом и ожидание эфира.

## Установка

```bash
npm install @streamfarm/sdk
```

## Ключ API

Ключ создаётся в личном кабинете: **Настройки → API-ключи**. Секрет показывается один раз. У ключа свои права (scopes),
срок и, если нужно, список трансляций, к которым он допущен. Какое право нужно методу, написано в таблице ниже и в его
подсказке.

API рассчитан на серверы и скрипты: **не встраивайте ключ в страницы и приложения, которые попадают к пользователям** —
с ключом можно управлять трансляциями от имени владельца. Храните его в переменной окружения:

```bash
export STREAMFARM_API_KEY=sf_…
```

## Быстрый старт

```ts
import { StreamFarm } from '@streamfarm/sdk';

const sf = new StreamFarm(); // ключ из STREAMFARM_API_KEY

const [region] = await sf.regions.list();
const stream = await sf.streams.create({ name: 'Вечерний эфир', regionUuid: region.uuid });

// Twitch с ключом, сохранённым в кабинете, и свой RTMP-сервер
await sf.platforms.add(stream.uuid, { type: 'twitch' });
await sf.platforms.add(stream.uuid, { type: 'custom_1', server: 'rtmp://live.example.org/app', key: 'my-key' });

const { rtmp } = await sf.streams.credentials(stream.uuid);
console.log('OBS:', rtmp.server, rtmp.key);

await sf.streams.waitUntilLive(stream.uuid);

for await (const event of sf.comments.watch(stream.uuid)) {
  if (event.type === 'comment') console.log(`${event.comment.author}: ${event.comment.message}`);
}
```

CommonJS тоже работает: `const { StreamFarm } = require('@streamfarm/sdk')`.

Готовые программы — в [`examples/`](examples): трансляция с нуля, модератор чата, реклама в эфире, отчёт за месяц.
Они на TypeScript: в клоне репозитория `npm ci && npm run build`, затем `node examples/<имя>.ts` (Node 22.18+ запускает
TypeScript сам).

Значения id — UUID из ответов API. Пустой id и `.` или `..` библиотека отклоняет сразу: из `..` адрес запроса
превратился бы в адрес трансляции.

## Клиент

```ts
const sf = new StreamFarm({
  apiKey: 'sf_…',                 // по умолчанию STREAMFARM_API_KEY
  baseUrl: 'https://api.streamfarm.ru/api/public/v1', // по умолчанию; локальный стек: http://localhost:3001/api/public/v1
  timeout: 30_000,                // мс на запрос вместе с чтением ответа; 0 — без ограничения
  maxRetries: 2,                  // повторы при сбоях (см. «Повторы»)
  userAgent: 'my-bot/1.2',        // добавляется к User-Agent: streamfarm-node/<версия> my-bot/1.2
  fetch: myFetch,                 // свой fetch: прокси, тесты, другая среда
  onResponse: (info) => log(info), // каждый ответ: метод, путь, статус, попытка, время, X-Correlation-Id, остаток лимита
});
```

Последний аргумент любого запроса — настройки этого вызова: `{ signal, timeout, maxRetries }`. У `comments.watch` и
`streams.waitUntilLive` свои настройки (см. ниже): их `timeout` — на всё ожидание.

## Методы

| Метод | Что делает | Право |
|---|---|---|
| `sf.keyInfo()` | Ключ клиента: название, права, трансляции, срок | — |
| `sf.regions.list()` | Регионы, в которых можно создать трансляцию | — |
| `sf.connections.list()` | Подключённые соцсети: какие площадки добавляются без сервера и ключа | `connections:read` |
| `sf.streams.list({ page, size, search })` | Страница трансляций, новые сначала | `streams:read` |
| `sf.streams.all({ size, search })` | Все трансляции, страница за страницей | `streams:read` |
| `sf.streams.get(id)` | Трансляция: настройки, идёт ли эфир, лимиты, показатели | `streams:read` |
| `sf.streams.create({ name, regionUuid, … })` | Создать трансляцию | `streams:write` |
| `sf.streams.update(id, { … })` | Изменить переданные поля | `streams:write` |
| `sf.streams.delete(id)` | Удалить, остановив эфир | `streams:write` |
| `sf.streams.activate(id)` | Сделать активной трансляцию, замороженную сверх тарифа | `streams:write` |
| `sf.streams.credentials(id)` | Сервер и ключ для энкодера (RTMP и WHIP) | `streams:credentials` |
| `sf.streams.obsProfiles(id, { orientation })` | Ступени готового профиля OBS, подогнанные под тариф и площадки: что отправляет каждая и какая нужна скорость отдачи | `streams:read` |
| `sf.streams.obsProfile(id, tier, { orientation, encoder, withKey, lang })` | Файлы готового профиля OBS одной ступени: положить в папку `folder` и импортировать в OBS | `streams:read`, с ключом — ещё `streams:credentials` |
| `sf.streams.regenerateCredentials(id)` | Сменить ключ, если старый попал к чужим: старый сразу перестаёт работать, идущий эфир прерывается; ответ — новые сервер и ключ | `streams:credentials` и `streams:write` |
| `sf.streams.waitUntilLive(id, { timeout, interval })` | Дождаться эфира | `streams:read` |
| `sf.platforms.list(streamId)` | Площадки трансляции и их состояние, без ключей | `platforms:read` |
| `sf.platforms.add(streamId, { type, server?, key?, chat? })` | Добавить площадку | `platforms:write` |
| `sf.platforms.setDestination(streamId, platformId, { server, key })` | Новый сервер и ключ площадки | `platforms:write` |
| `sf.platforms.enable(…)` / `disable(…)` | Включить и выключить площадку | `platforms:write` |
| `sf.platforms.delete(streamId, platformId)` | Убрать площадку | `platforms:write` |
| `sf.ads.list(streamId)` | Реклама трансляции | `ads:read` |
| `sf.ads.create(streamId, { title, advertiser, erid })` | Добавить рекламу | `ads:write` |
| `sf.ads.update(streamId, adId, { … })` | Изменить; `null` очищает рекламодателя или ERID | `ads:write` |
| `sf.ads.delete(streamId, adId)` | Удалить рекламу не в эфире | `ads:write` |
| `sf.overlay.get(streamId)` | Что в оверлее сейчас и сколько осталось | `ads:read` |
| `sf.overlay.show(streamId, { adUuid, durationSec? })` | Показать рекламу в эфире | `overlay:write` |
| `sf.overlay.hide(streamId)` | Скрыть рекламу | `overlay:write` |
| `sf.comments.list(streamId, { after, since, limit, platformTypes })` | Комментарии, старые сначала | `comments:read` |
| `sf.comments.watch(streamId, { … })` | Следить за чатом (см. «Чат») | `comments:read` |
| `sf.comments.listDeleted(streamId, { since, limit })` | Комментарии, которые удалил стример | `comments:read` |
| `sf.comments.counts(streamId, { since, platformTypes })` | Сколько комментариев, всего и по площадкам | `comments:read` |
| `sf.comments.delete(streamId, commentId)` | Удалить комментарий на площадке | `comments:moderate` |
| `sf.comments.ban(streamId, commentId, { durationSec? })` | Тайм-аут автору или бан навсегда (без `durationSec`) | `comments:moderate` |
| `sf.studio.get(streamId)` | Комната студии: доступна ли, кто в ней, приглашения | `studio:read` |
| `sf.studio.participants(streamId)` | Кто в комнате | `studio:read` |
| `sf.studio.removeParticipant(streamId, identity)` | Удалить гостя из комнаты | `studio:write` |
| `sf.studio.invites(streamId)` | Приглашения (ссылки — только с `studio:write`) | `studio:read` |
| `sf.studio.createInvite(streamId, { label, maxUses, expiresInHours })` | Пригласить гостя: `{ invite, url }` | `studio:write` |
| `sf.studio.revokeInvite(streamId, inviteId)` | Отозвать приглашение | `studio:write` |
| `sf.studio.hostToken(streamId)` | Токен ведущего для комнаты (LiveKit) | `studio:write` |
| `sf.stats.get({ from, to, interval, timeZone, streamUuid })` | Время в эфире, трафик, эфиры по дням или месяцам | `streams:read` |
| `sf.broadcasts.list({ page, size, streamUuid, from, to })` / `all(…)` | История эфиров | `streams:read` |
| `sf.account.plan()` | Тариф: опции, лимиты и сколько занято, что продаётся | `billing:read` |
| `sf.account.payments({ page, size })` / `allPayments()` | Платежи | `billing:read` |

Методы возвращают сам объект или массив, без обёрток `{ item }` и `{ items }` API. Списки со страницами (`streams.list`,
`broadcasts.list`, `account.payments`) возвращают `{ items, pagination: { page, size, total, pages } }`. Удаление
возвращает `undefined`, кроме `comments.delete` — он возвращает удалённый комментарий. Удаление, повторённое после
обрыва связи, считается сделанным, если объекта уже нет (его удалила первая попытка). Время в ответах — строки ISO 8601 в UTC, как в API; в параметрах можно передавать и `Date`.

## Страницы

```ts
for await (const stream of sf.streams.all()) {
  console.log(stream.name, stream.live ? 'в эфире' : '');
}
```

`all()` запрашивает страницы по очереди и останавливается, когда они кончились или вы вышли из цикла. Трансляция,
созданная во время перебора, сдвигает список, но одна и та же трансляция не попадётся дважды.

## Чат

`comments.watch` выдаёт каждый новый комментарий один раз, со всех площадок, в порядке, в котором StreamFarm их получил,
и удаления стримера:

```ts
const stop = new AbortController();

for await (const event of sf.comments.watch(streamId, {
  interval: 5000,                // как часто читать чат; по умолчанию 5 с
  platformTypes: ['twitch', 'youtube'], // только эти площадки
  includeHistory: false,         // true — сначала последние historyLimit (100) комментариев
  deletions: true,               // события { type: 'deleted', uuid, deletedAt }
  signal: stop.signal,
  onError: (error) => console.warn(error.message), // сбои, которые watch пережидает
})) {
  if (event.type === 'comment') show(event.comment);
  else hide(event.uuid);
}
```

- Watch читает чат курсором `after` — по времени получения комментария (`receivedAt`), а не публикации на площадке
  (`publishedAt`). YouTube и VK StreamFarm читает раз в 15–60 секунд, поэтому их комментарии приходят позже более новых
  с Twitch; курсор по `publishedAt` такие опоздавшие терял бы. API без `after` (до его выхода) watch читает по `since` с
  запасом в 2 минуты.
- С удалениями watch делает два запроса за интервал: при 5 с это 24 запроса в минуту из 120 на ключ.
- Сбои сети, ошибки сервера и лимит запросов watch пережидает (пауза удваивается, до минуты) и сообщает о них в
  `onError`. Остальные ошибки — нет права, нет трансляции, нет единого чата в тарифе (`plan_limit`) — завершают цикл.
- Цикл бесконечный: выйдите из него `break` или остановите через `signal` (тогда он завершится с `signal.reason`).
- Пока программа читает чат, StreamFarm читает YouTube так же часто, как для открытой студии.

## Ошибки

Всё, что бросает библиотека, — `StreamFarmError`. Если ответил API — `ApiError` с полями `status`, `code`, `message`,
`details`, `correlationId` (назовите его, если пишете в поддержку) и `rateLimit`. Класс зависит от HTTP-статуса, точная
причина — в `code`:

| Класс | Статус | Например |
|---|---|---|
| `AuthenticationError` | 401 | Нет ключа, ключ неверный, отозван или истёк |
| `PermissionError` | 403 | `insufficient_scope` — нет права (`details.required`), `plan_limit` — лимит тарифа (`details.limit`, `max`, `current`), `account_blocked` — аккаунт заблокирован администрацией StreamFarm, `forbidden` |
| `NotFoundError` | 404 | Нет объекта, он чужой или вне трансляций ключа |
| `ConflictError` | 409 | `stream_not_live`, `connection_required` (`details.type`), `ad_on_air`, `invite_limit`, … |
| `ValidationError` | 400, 422 | `bad_request` (`details` — где), `ad_incomplete`, `ad_text_too_long`, `not_supported` |
| `RateLimitError` | 429 | Больше 120 запросов в минуту; `retryAfter` — через сколько секунд можно снова |
| `ServerError` | 5xx | `core_unavailable`, `platform_unavailable`, `platform_refused`, `platform_quota_exceeded`, … |
| `ConnectionError` | — | Ответа нет: DNS, TLS, обрыв; `cause` — исходная ошибка |
| `TimeoutError` | — | Ответа нет дольше `timeout` (подкласс `ConnectionError`) |
| `WaitTimeoutError` | — | `waitUntilLive` не дождался эфира |

```ts
import { ConflictError, PermissionError } from '@streamfarm/sdk';

try {
  await sf.platforms.add(streamId, { type: 'youtube' });
} catch (error) {
  if (error instanceof ConflictError && error.code === 'connection_required') {
    console.log('Подключите YouTube в кабинете');
  } else if (error instanceof PermissionError && error.code === 'plan_limit') {
    console.log('Лимит тарифа:', error.details);
  } else {
    throw error;
  }
}
```

Все коды и их причины — в [документации API](https://api.streamfarm.ru/api/public/v1/docs). `code` — строка: новые коды
API не ломают старые версии библиотеки.

## Повторы и лимит запросов

Запрос повторяется до `maxRetries` раз (по умолчанию 2) с паузой 0,5 с, 1 с, … :

- `429` — любой запрос: сверх лимита API отказывает до того, как что-то сделать. Пауза — из `Retry-After`; если
  API просит ждать дольше минуты, сразу `RateLimitError`;
- нет ответа, `502` (медиасервер, площадка или сервер комнат не ответили, API перезапускается), `503`, `504` — только
  `GET`, `PUT` и `DELETE`;
- `POST` и `PATCH` при ошибке сервера не повторяются: реклама могла уже выйти в эфир, автор — получить бан;
- отказы площадок (`platform_refused`, `platform_quota_exceeded`, `platform_reconnect_required`) не повторяются:
  повтор получит тот же ответ.

Лимит — 120 запросов в минуту на ключ. Остаток виден в `onResponse` (`info.rateLimit`) и в `error.rateLimit`.

## Тайм-ауты и отмена

```ts
const controller = new AbortController();
setTimeout(() => controller.abort(), 5000);

await sf.streams.list({}, { signal: controller.signal, timeout: 10_000 });
```

Отменённый вызов завершается с `signal.reason`, как `fetch`; не пришедший вовремя — с `TimeoutError`.

## Типы

Типы объектов API — `Stream`, `Platform`, `Comment`, `Ad`, `Overlay`, `Credentials`, `Stats`, `Broadcast`, `Plan`,
`Payment`, `Studio`, `StudioInvite`, … — и тел запросов — `StreamCreateParams`, `PlatformCreateParams`, … —
экспортируются из пакета. Они сгенерированы из OpenAPI-документа API, описания полей — из его документации:

```ts
import type { Stream, PlatformType } from '@streamfarm/sdk';
```

## Если в API появилось новое

Новые поля ответов приходят сразу: библиотека отдаёт ответ как есть. Новый маршрут, которого эта версия ещё не знает,
можно вызвать через `sf.request` — с ключом, повторами и ошибками библиотеки:

```ts
const answer = await sf.request('GET', `/streams/${streamId}/something-new`, { query: { limit: 10 } });
```

## Совместимость

Node.js 20 и новее; Bun, Deno, Cloudflare Workers и другие среды с `fetch` (для них передайте ключ в `apiKey`). В
браузере не используйте: ключ попадёт к пользователям.

Ключ хранится в настоящем приватном поле клиента: `console.log(sf)` и `JSON.stringify(sf)` его не показывают, в тексты
ошибок он не попадает.

## Разработка

```bash
npm install
npm test               # тесты, без сети
npm run lint && npm run typecheck
npm run build && npm run check:package
```

- `spec/openapi.json` — снимок OpenAPI-документа API: из него генерируются типы (`src/generated/`), по нему проверяется
  каждый метод (`test/contract.test.ts`). `npm run spec:update` скачивает свежий и перегенерирует типы,
  `npm run spec:check` сравнивает снимок с живым API (раз в неделю это делает GitHub Actions).
- `npm run test:live` — проверка на настоящем API с ключом из `STREAMFARM_API_KEY` (и `STREAMFARM_BASE_URL`); с
  `STREAMFARM_WRITE=1` создаёт временную трансляцию и удаляет её. Каждый ответ сверяется со схемами документа.
- Выпуск: версия в `package.json`, `src/version.ts` и `CHANGELOG.md`, затем тег `vX.Y.Z`. GitHub Actions
  (`release.yml`) проверяет код и выкладывает версию на npm на согласование (`npm stage publish`, trusted publishing с
  provenance); опубликованной она станет, когда сопровождающий одобрит её с 2FA: npmjs.com → пакет → Staged Packages
  или `npm stage approve <stage-id>`. Тег версии, которая на npm уже есть, ничего не публикует.

## Лицензия

[MIT](LICENSE)
