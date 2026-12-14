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

Для проверки кода выполни `bun run typecheck` и `bun run lint`.
После изменения типов обнови JSON-схему командой `bun run generateJsonSchema`.

## Blue-green деплой в продакшен

```sh
bash rerun-prod.sh
```

В Docker Compose два сервиса — `event-saver-blue` (**9100**) и `event-saver-green` (**9101**).
Скрипт деплоя автоматически ставит активный порт первым в `/etc/nginx/snippets/event-saver-active.conf`.

Скрипт запускает новую версию в неактивном сервисе. Если healthcheck не проходит, старая версия продолжает работать.
После успешной проверки скрипт переключает Nginx на новый порт и только после подтверждения останавливает старый контейнер.
Redis при деплое не перезапускается.
