# Загрузка Film Camera на CurseForge (и MCPEDL) — пошагово

(Заготовка из Prank Chest. Заполнить перед первым релизом; что проверено там — отмечено.)

| Файл | Куда |
|---|---|
| `summary.txt` | поле **Summary** (одно предложение) |
| `description.md` | поле **Description** (редактор в режиме **Markdown**) |
| `changelog-v<версия>.md` | поле **Changelog** при загрузке файла |
| `images/avatar-400x400.png` | **Avatar / Logo** (PNG, не webp) |
| `images/gallery-*.png` | вкладка **Images** |
| `images/mcpedl-banner-720x340.png` | вкладка **Images**, название картинки строго `MCPEDL` |
| `screenshots-todo.md` | какие скриншоты снять в игре перед загрузкой (MCPEDL: минимум 3 настоящих) |

## Проект (authors.curseforge.com → Create Project → Minecraft Bedrock)

| Поле | Значение |
|---|---|
| Class | **Addons** (в файле и behavior-, и resource-пак) |
| Name | `Film Camera` — без «Minecraft», «addon» и номера версии |
| License | **Apache License version 2.0** |
| Project Distribution (3rd party) | **ВКЛЮЧИТЬ** — без этого не будет MCPEDL |
| Experimental | **ВЫКЛЮЧИТЬ** — иначе проект не попадёт в поиск и не синхронизируется |
| Source / Issues | `https://github.com/kvadrage/minecraft-film-camera` / `https://github.com/kvadrage/minecraft-film-camera/issues` |

## Файл

| Поле | Значение |
|---|---|
| File | `FilmCamera-v<версия>.mcaddon` из GitHub-релиза (или `dist/` после `npm run build`) |
| Release Type | **Beta**, пока идёт бета-тест; потом **Release** |
| Supported Versions | от **1.26.30** до последней проверенной (перечислить, на каких версиях BDS прошли тесты) |

## MCPEDL
Привязать CurseForge в профиле mcpedl.com (**Connected Accounts**) — страница появится там сама после одобрения
первого файла. Настоящий сайт — **mcpedl.com**.

## Модерация и следующие версии
Не удалять и не перезаливать проект, чтобы обойти отказ. Новая версия = новый файл с changelog; версию в манифестах
обязательно поднимать — иначе игра откажет в импорте («Обнаружен дубликат набора»). Новая версия и не заменяет
старую (Android 26.70): обе остаются в игре, и мир переключают вручную (README, «Updating a world»).
