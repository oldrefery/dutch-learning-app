# Возвратные глаголы, запись на слух кириллицей и запрос уточнения

Третий живой прогон на том же замороженном наборе из 40 вводов. Использован реальный `gemini-3.8-flash` и локальный обработчик. Версии обработчика по порядку — `03001b61`, `2cc4d8bc`, `fb1f2489`. Эталонные ответы и критерии оценки карточек сохранены. Для запроса уточнения стенд теперь отдельно проверяет код ответа и наличие сообщения пользователю.

| Метрика                                                           | Первый замер | После исправления опечаток | Текущая версия |
| ----------------------------------------------------------------- | -----------: | -------------------------: | -------------: |
| Нужная карточка из 38 разрешимых вводов                           |           30 |                         35 |             38 |
| Верная цель и все проверки полей из 38                            |           27 |                         33 |             33 |
| Правильное уточнение из 2 неразрешимых вводов                     |            0 |                          0 |              2 |
| Нужная карточка или ожидаемое уточнение из 40                     |           30 |                         35 |             40 |
| Сразу получена нужная карточка из 14 ожидаемых исправлений        |            7 |                         12 |             14 |
| Нужная карточка для разрешимого ввода по звучанию кириллицей из 2 |            0 |                          0 |              2 |
| HTTP 500 на холодном вводе                                        |            5 |                          1 |              0 |
| Обращения к Gemini                                                |           55 |                         55 |             57 |
| Медиана до выдачи холодной карточки, с                            |         9,01 |                       13,9 |          11,04 |
| Повтор вернул те же лемму и переводы из кэша                      |        23/31 |                      26/36 |          29/38 |

## Что увидел бы ученик

- `фитс` — Сразу · fiets · велосипед. Обращений к модели — 2.
- `s...ng` — Уточнение · HTTP 400 · «Could you write more of the word as it sounded, or enter the full Dutch phrase you heard?». Обращений к модели — 0.
- `verslaapt` — Сразу · zich verslapen · проспать. Обращений к модели — 2.
- `данкювел` — Сразу · dank u wel · большое спасибо, спасибо вам. Обращений к модели — 2.
- `х...н` — Уточнение · HTTP 400 · «Could you write more of the word as it sounded, or enter the full Dutch phrase you heard?». Обращений к модели — 0.

## По каждому вводу

Поля в последней колонке перечислены для выданной карточки. «Пройдены» означает совпадение проверяемых полей с разметкой.

| ID  | Ввод                                    | Предыдущий замер                                | Текущий замер                                   | Проверки полей      |
| --- | --------------------------------------- | ----------------------------------------------- | ----------------------------------------------- | ------------------- |
| H01 | werken                                  | После выбора · werken                           | После выбора · werken                           | Пройдены            |
| H02 | werken aan                              | Сразу · werken aan                              | Сразу · werken aan                              | Пройдены            |
| H03 | samen                                   | Сразу · samen                                   | Сразу · samen                                   | Пройдены            |
| H04 | de meneer                               | Сразу · meneer                                  | Сразу · meneer                                  | Пройдены            |
| H05 | spelen                                  | После выбора · spelen                           | После выбора · spelen                           | is_irregular        |
| H06 | zwemmen                                 | После выбора · zwemmen                          | После выбора · zwemmen                          | Пройдены            |
| H07 | rekenen op                              | Сразу · rekenen op                              | Сразу · rekenen op                              | Пройдены            |
| H08 | aanlopen                                | После выбора · aanlopen                         | После выбора · aanlopen                         | Пройдены            |
| D01 | ontgemakkelijk                          | Сразу · ongemakkelijk                           | Сразу · ongemakkelijk                           | Пройдены            |
| D02 | de uitgevrerij                          | Сразу · uitgeverij                              | Сразу · uitgeverij                              | paired-translations |
| D03 | op zijn tandvlees looen                 | Сразу · op zijn tandvlees lopen                 | Сразу · op zijn tandvlees lopen                 | Пройдены            |
| D04 | de bibliot heek                         | Сразу · bibliotheek                             | Сразу · bibliotheek                             | Пройдены            |
| D05 | sjofeur                                 | Сразу · chauffeur                               | Сразу · chauffeur                               | Пройдены            |
| D06 | fakansie                                | Сразу · vakantie                                | Сразу · vakantie                                | Пройдены            |
| D07 | фитс                                    | Ввод отклонён · HTTP 400                        | Сразу · fiets                                   | paired-translations |
| D08 | s...ng                                  | Сразу · slang                                   | Уточнение · HTTP 400                            | —                   |
| D09 | rauw                                    | Сразу · rauw                                    | После выбора · rauw                             | Пройдены            |
| D10 | rouw                                    | После выбора · rouw                             | После выбора · rouw                             | Пройдены            |
| D11 | de uitstoot                             | Сразу · uitstoot                                | Сразу · uitstoot                                | Пройдены            |
| D12 | verslaapt                               | Ошибка обработчика · HTTP 500                   | Сразу · zich verslapen                          | Пройдены            |
| D13 | Ik ben opgelicht                        | Сразу · Ik ben opgelicht                        | Сразу · ik ben opgelicht                        | Пройдены            |
| D14 | Ik ben opgelucht                        | Сразу · Ik ben opgelucht                        | Сразу · Ik ben opgelucht                        | Пройдены            |
| D15 | Het zwarte schaap staat in de wei       | Сразу · Het zwarte schaap staat in de wei       | Сразу · Het zwarte schaap staat in de wei       | Пройдены            |
| D16 | Ik ben het zwarte schaap van de familie | Сразу · Ik ben het zwarte schaap van de familie | Сразу · Ik ben het zwarte schaap van de familie | paired-translations |
| T01 | het antword                             | Сразу · antwoord                                | Сразу · antwoord                                | Пройдены            |
| T02 | waarschijnljik                          | Сразу · waarschijnlijk                          | Сразу · waarschijnlijk                          | Пройдены            |
| T03 | goede moorgen                           | Сразу · goedemorgen                             | Сразу · goedemorgen                             | Пройдены            |
| T04 | met de deur in hius vallen              | Сразу · met de deur in huis vallen              | Сразу · met de deur in huis vallen              | Пройдены            |
| T05 | kadoow                                  | Сразу · cadeau                                  | Сразу · cadeau                                  | Пройдены            |
| T06 | данкювел                                | Ввод отклонён · HTTP 400                        | Сразу · dank u wel                              | Пройдены            |
| T07 | trein staasion                          | Сразу · treinstation                            | Сразу · treinstation                            | Пройдены            |
| T08 | х...н                                   | Ввод отклонён · HTTP 400                        | Уточнение · HTTP 400                            | —                   |
| T09 | haar                                    | После выбора · haar                             | После выбора · haar                             | Пройдены            |
| T10 | het haar                                | Сразу · haar                                    | Сразу · haar                                    | paired-translations |
| T11 | zij                                     | После выбора · zij                              | После выбора · zij                              | Пройдены            |
| T12 | liep                                    | Сразу · lopen                                   | Сразу · lopen                                   | Пройдены            |
| T13 | genieten                                | После выбора · genieten                         | После выбора · genieten                         | Пройдены            |
| T14 | genieten van                            | Сразу · genieten van                            | Сразу · genieten van                            | Пройдены            |
| T15 | Ik voel me niet lekker                  | Сразу · ik voel me niet lekker                  | Сразу · ik voel me niet lekker                  | Пройдены            |
| T16 | Dat klopt niet                          | Сразу · dat klopt niet                          | Сразу · Dat klopt niet                          | Пройдены            |

## Границы проверки

Для каждого ввода выполнен один холодный прогон и повтор полученной карточки с тёплым кэшем. Для кириллицы модель сначала предлагает нидерландское написание по звучанию. Для пропусков внутри слова обработчик возвращает HTTP 400 с кодом `WORD_NEEDS_CLARIFICATION` и просьбой ввести больше звуков или полную фразу. Эта развилка срабатывает до обращения к кэшу и модели. В тесте формы глагола проверены лемма, часть речи и признак возвратности.

Примеры на слух составлены для теста. Это измерение ответа API, а проверка естественности всех переводов и ввод на физическом телефоне находятся за пределами прогона. Между живыми прогонами отдельные ответы модели могут меняться.

[Предыдущее сравнение](corrections.md) · [Новые ответы](phonetic-live.jsonl) · [Размеченные случаи](../../../scripts/word-analysis-eval/cases.json) · [Команда живого прогона](../../../scripts/word-analysis-eval/README.md)
