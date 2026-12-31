# Knihovny třetích stran (hostované u nás)

Knihovny jsou tady místo načítání z CDN (jsdelivr, unpkg): na stránkách
s přihlášením by kompromitované CDN mohlo podstrčit skript, který si přečte
session uživatele. Z vlastní domény to nejde a stránky můžou mít přísnou
Content-Security-Policy (`script-src 'self'`).

| Složka | Balíček | Verze | Zdroj |
|---|---|---|---|
| `supabase-js/` | `@supabase/supabase-js` | 2.110.0 | `dist/umd/supabase.js` z npm |
| `ionicons/` | `ionicons` | 7.1.0 | `dist/ionicons/*.js` z npm + vybrané ikony z `dist/ionicons/svg/` |

## Přidání nové ikony

Ve `svg/` jsou jen ikony, které web používá. Pro novou ikonu zkopírujte
`<název>.svg` z balíčku ionicons 7.1.0 (`dist/ionicons/svg/`) do
`vendor/ionicons/svg/`, jinak se nezobrazí. Názvy: https://ionic.io/ionicons

## Aktualizace

```sh
npm pack @supabase/supabase-js@<verze> ionicons@<verze>
```

Z rozbalených balíčků zkopírovat soubory podle tabulky a upravit verzi
v tabulce. U ionicons zkopírovat všechny `p-*.js` (názvy se mezi verzemi mění,
staré smazat).
