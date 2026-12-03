# EventSaver

Принимает события мода wotstat-analytics, проверяет их по JSON-схеме и сохраняет в ClickHouse.

Типы событий и их вспомогательные типы находятся в [events](src/types/events). Файл [events.ts](src/types/events.ts) переэкспортирует события, а общие типы находятся в [utils](src/types/utils).
На графе типы сгруппированы по файлам; стрелки идут от базового типа к наследнику, `Omit` исключает указанное поле.

```mermaid
flowchart TB
  subgraph utils["src/types/utils"]
    subgraph eventFile["event.ts"]
      event["Event"]
      hangar["HangarEvent"]
      legacyHangar["LegacyHangarEvent"]
      battle["BattleEvent (+ token, battleTime)"]

      event --> hangar
      event --> legacyHangar
      event --> battle
    end

    subgraph battleInfoFile["battleInfo.ts"]
      staticInfo["StaticBattleInfo (внутренний)"]
      dynamic["DynamicBattleInfo"]

      staticInfo --> dynamic
    end

    player["PlayerInfo · playerInfo.ts"]
    server["ServerInfo · serverInfo.ts"]
    session["SessionMeta · sessionMeta.ts"]
    extra["BattleExtra · battleExtra.ts"]

    extra --> dynamic
    dynamic --> battle

    player --> hangar
    player -->|Partial| legacyHangar
    player --> battle
    server --> hangar
    server -->|Partial| legacyHangar
    server --> battle
    session --> hangar
    session -->|Partial| legacyHangar
    session --> battle
  end

  subgraph eventsFile["src/types/events/"]
    start["OnBattleStart"]
    shot["OnShot"]
    result["OnBattleResult"]
    lootbox["OnLootboxOpen"]
    raccoon["OnRaccoonRaidReward"]
    comp7["OnComp7Info"]
    moe["OnMoeInfo"]
    account["OnAccountStats"]
  end

  battle -->|"Omit: token"| start
  battle --> shot
  battle -->|"Omit: battleTime"| result

  legacyHangar --> lootbox
  hangar --> raccoon
  hangar --> comp7
  legacyHangar --> moe
  legacyHangar --> account

  classDef base fill:#eef2ff,stroke:#6366f1
  classDef internal fill:#fff7ed,stroke:#c2410c,stroke-dasharray:5 5
  classDef finalEvent fill:#ecfdf5,stroke:#10b981
  class event,hangar,legacyHangar,battle,dynamic,player,server,session,extra base
  class staticInfo internal
  class start,shot,result,lootbox,raccoon,comp7,moe,account finalEvent
```

Проверки: `bun run typecheck`, `bun run lint`, `bun test`.
Обновление JSON-схемы после изменения типов: `bun run generateJsonSchema`.

## Обновление БД перед выпуском

Для контекста открытия коробок выполнить [миграцию lootbox](migrations/20261203_lootbox_opening_context.sql)
в базе из `CLICKHOUSE_DATABASE` **до** обновления EventSaver. После миграции обновить
EventSaver, затем клиентский логгер и frontend. Старая версия сервера и старые клиенты
совместимы с новыми колонками; старый EventSaver принимает дополнительные поля, но
не сохраняет их. Откат приложения не требует удаления колонок.

`openingContextVersion = 1` описывает состояние **до** открытия. `lootboxStage` —
номер этапа с 1; `NULL` означает неизвестный этап. `contextStatus = 'single'`
принимается только при `openCount = recordBoxCount = 1` и явно переданных обоих
списках пула гаранта: отсутствие списка не доказывает, что группа пуста. Контекст пачки нельзя
приписать каждому результату, потому что внутри неё возможны переход этапа и гарант.
Для пачек и неполного контекста сохраняются неизвестный этап и неизвестный гарант.

`guaranteeState = 'threshold'` означает достижение порога гаранта, а не доказанное
принудительное начисление. `not_reached` означает, что порог не достигнут,
`not_applicable` — что гаранта для этой группы нет, `unknown` — что данных недостаточно.
`guaranteeLimitName`, `guaranteeFrequency` и `guaranteeAttemptsBefore` сохраняют
исходный счётчик; частота 0 явно обозначает отсутствие гаранта у группы.
Если заявленное состояние не подтверждается именем лимита и счётчиками,
сервер сохраняет `unknown`, оставляя отдельно известные этап и полный пул.
`guaranteeVehicleTags` и `guaranteeLootboxTags` описывают основной
пул текущего этапа, затрагиваемый гарантом, а не фактически полученные награды.
Независимые дополнительные награды остаются в событии даже на пороговом открытии.
Основная частота выбранного этапа учитывает все успешные одиночные открытия
с сохранённым известным этапом, включая `threshold` и `unknown`. Разбивка
`not_reached`/`not_applicable`, `threshold`, `unknown` состоит из непересекающихся
групп; неизвестное состояние гаранта не превращается в обычный розыгрыш.
Только для отдельной оценки допороговой частоты основной группы из числителя
и знаменателя исключаются пороговые открытия и открытия с неизвестным гарантом.
Общая частота независимых дополнительных наград также включает все открытия этапа.
Частоты по этапу всё ещё зависят от владения техникой.

`tokenCountMode` указывает семантику `raw`-токенов (`net` — дельта инвентаря,
`reward` — уже начисленная награда). Сервер сохраняет готовые `parsed`-количества
без повторных поправок. У старых событий версия остаётся 0, этап и счётчики —
`NULL`, состояния и режим токенов — `unknown`, пулы — пустые массивы. Миграция
не восстанавливает исторические этапы/гаранты и не исправляет количества задним числом.

Вручную выполнить [поля ангарных событий и rank](migrations/20261115_hangar_context_and_comp7_rank.sql), затем [счётчики новых снарядов](migrations/20261115_supported_shells.sql).
Старая версия EventSaver продолжит работать: новые колонки имеют дефолты, существующие колонки (включая `eliteRating`) сохраняются. Скрипты допускают повторное выполнение.

## Продакшен: blue-green деплой

```sh
bash rerun-prod.sh
```

В compose два сервиса: `event-saver-blue` (порт **9100**) и `event-saver-green` (порт **9101**).
Скрипт собирает и запускает неактивный сервис, ждёт успешного healthcheck, затем останавливает и удаляет старый контейнер.
Остановка через SIGTERM даёт приложению завершить запросы и вставки в ClickHouse. Redis при деплое не перезапускается.
Если новая версия не прошла healthcheck, старая продолжает работать.

nginx на хосте должен проксировать `/api` на оба порта:

```nginx
upstream event_saver {
  server 127.0.0.1:9100 max_fails=1 fail_timeout=10s; # blue
  server 127.0.0.1:9101 max_fails=1 fail_timeout=10s; # green
}

# Внутри server { ... }
location /api {
  proxy_pass http://event_saver;
  proxy_next_upstream error timeout non_idempotent;
  proxy_next_upstream_tries 2;
  proxy_connect_timeout 2s;
  proxy_set_header Host $host;
  proxy_set_header X-Real-IP $remote_addr;
  proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
  proxy_set_header X-Forwarded-Proto $scheme;
}
```

`non_idempotent` разрешает nginx повторять POST-запросы на живой контейнер при ошибке соединения.
Откат — повторный деплой предыдущего коммита.
