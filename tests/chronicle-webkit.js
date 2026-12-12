// Injected only by ChronicleWebKit.m in a nonpersistent test window.
(() => {
  const historyKey = 'palantir.history.v1'
  const watch = (i, project, tag) => {
    const endedAt = new Date().setHours(10, 30 + i, 0, 0)
    return { id: 'e' + i, mode: 'focus', startedAt: endedAt - 600000, endedAt, durationMs: 600000, task: 'Task ' + i, project, tag }
  }
  const entries = [watch(0, 'Book', 'Write'), watch(1, 'Book', 'Plan'), watch(2, 'House', 'Plan')]
  localStorage.setItem(historyKey, JSON.stringify(entries))
  localStorage.setItem('palantir.session.v1', JSON.stringify({
    version: 2, mode: 'focus', task: '', completed: 0, clock: { status: 'ready', remaining: 1500000 },
    preferences: { focus: 25, short: 5, long: 15, interval: 4, theme: 'system', artwork: 'orb',
      autoBreak: false, autoFocus: false, spotify: true, dailyGoal: 60, weeklyGoal: 300 },
  }))
  const spotify = { postMessage: async () => ({ state: 'track', title: 'Test track', artist: 'Artist', playing: true }) }
  const files = []
  const exporter = { postMessage: async file => { files.push(file); return { status: 'saved' } } }
  Object.defineProperty(window, 'webkit', { value: { messageHandlers: { palantirSpotify: spotify, palantirExport: exporter } } })

  const find = selector => document.querySelector(selector)
  const button = name => [...document.querySelectorAll('button')].find(el => el.textContent.trim() === name)
  const check = (value, message) => { if (!value) throw Error(message) }
  const choose = (el, value) => {
    el.value = value
    el.dispatchEvent(new Event('change', { bubbles: true }))
  }
  async function until(predicate, message) {
    for (let i = 0; i < 80; i++) {
      if (predicate()) return
      await new Promise(resolve => setTimeout(resolve, 40))
    }
    throw Error(message)
  }
  async function run() {
    await until(() => find('.spotify-controls'), 'No Spotify controls')
    const wizard = find('.wizard-bar')
    wizard.focus()
    check(find('.wizard-tip'), 'No initial keyboard tooltip')
    wizard.click()
    find('[aria-label="Close chronicle"]').click()
    await until(() => document.activeElement === wizard, 'Lost keyboard focus')
    check(!find('.wizard-tip'), 'Wizard covers Spotify after header close')
    wizard.dispatchEvent(new MouseEvent('mousemove', { bubbles: true }))
    check(find('.wizard-tip'), 'Fresh hover should show tooltip')
    wizard.click()
    button('Close').click()
    check(!find('.wizard-tip'), 'Wizard covers Spotify after footer close')
    wizard.click()
    const filters = document.querySelectorAll('.chronicle-filters select')
    choose(filters[0], ':Book')
    choose(filters[1], ':Plan')
    check(document.querySelectorAll('.ledger-row').length === 1, 'Ledger did not filter')
    check(find('.stat-value').innerText === '10m', 'Wrong filtered summary')
    check(find('.goal progress').value === 600000, 'Wrong filtered goal')
    const today = find('.hm-cell[tabindex="0"]')
    today.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    await until(() => document.activeElement === find('[aria-label="Recent sessions"]'), 'Keyboard day navigation')
    button('All dates').click()
    today.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    check(button('All dates'), 'Mouse day navigation')
    button('Export CSV').click()
    await until(() => files.length === 1 && !button('Export backup').disabled, 'CSV export failed')
    check(files[0].filename.endsWith('.csv'), 'Wrong CSV extension')
    const csv = files[0].content.trim().split('\r\n')
    check(csv.length === 2 && csv[1].includes('"Book","Plan","Task 1"'), 'Unexpected filtered CSV rows')
    button('Export backup').click()
    await until(() => files.length === 2, 'JSON export failed')
    const full = JSON.parse(files[1].content)
    check(files[1].filename.endsWith('.json') && full.entries.length === 3, 'Full backup lost filtered sessions')
    check(full.preferences.weeklyGoal === 300, 'Full backup lost goal settings')
    button('Clear filters').click()

    const backup = find('[aria-label="Local backups"]')
    choose(backup.querySelector('select'), '3')
    const snapshots = () => backup.querySelectorAll('.snapshot-row button')
    await until(() => snapshots().length === 1, 'First snapshot missing')
    backup.querySelector('details').open = true
    find('.delete-act').click()
    await until(() => snapshots().length === 2, 'Second snapshot missing')
    snapshots()[1].click()
    await until(() => button('Confirm restore'), 'Missing preview')
    check(find('[aria-label="Restore preview"]').innerText.includes('1 new'), 'Wrong preview')
    button('Cancel').click()
    check(JSON.parse(localStorage.getItem(historyKey)).length === 2, 'Cancel changed data')
    snapshots()[1].click()
    await until(() => button('Confirm restore'), 'Missing second preview')
    button('Confirm restore').click()
    check(JSON.parse(localStorage.getItem(historyKey)).length === 3, 'Missing recovered session')
    await until(() => snapshots().length === 3, 'Missing restored snapshot')
    find('.delete-act').click()
    await until(() => backup.querySelector('.snapshot-row').innerText.includes('2 sessions'), 'Missing updated snapshot')
    check(snapshots().length === 3, 'Retention limit exceeded')
  }
  window.addEventListener('load', async () => {
    try {
      await run()
      document.documentElement.dataset.result = 'PASS wizard, Spotify, filters, goals, heatmap, CSV, JSON, backup recovery and retention'
    } catch (e) {
      document.documentElement.dataset.result = 'FAIL ' + e + ' ' + e.stack
    }
  })
})()
