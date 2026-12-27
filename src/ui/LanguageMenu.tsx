import { LANGUAGES, useLanguage, useT } from '../i18n'
import { Flag } from './Flag'
import { setPreferences } from './preferences'
import { Button, Menu, Tip } from './primitives'

/**
 * Language of the interface, in the top bar: a button with the flag and the code of the current language
 * opens the list of the languages (native names), the current one checked. The choice is a preference of the device
 * (`preferences.ts`).
 */
export function LanguageMenu() {
  const t = useT()
  const language = useLanguage()
  const current = LANGUAGES.find((l) => l.code === language) ?? LANGUAGES[0]
  return (
    <Menu
      label={t('topbar.language.menu')}
      items={LANGUAGES.map((l) => ({
        id: l.code,
        label: l.name,
        icon: <Flag code={l.code} />,
        lang: l.code,
        selected: l.code === language,
        onSelect: () => setPreferences({ language: l.code }),
      }))}
      trigger={
        <Tip text={t('topbar.language.label')}>
          <Button
            variant="icon"
            className="btn-chrome gap-1.5 px-2 text-hint font-medium tracking-wide"
            data-testid="language-button"
            aria-label={t('topbar.language.aria', { name: current.name })}
          >
            <Flag code={current.code} />
            <span className="phone-any:hidden">{current.code.toUpperCase()}</span>
          </Button>
        </Tip>
      }
    />
  )
}
