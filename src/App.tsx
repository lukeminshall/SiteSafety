import { Navigate, Route, Routes } from 'react-router-dom'
import { GatePage } from './gate/GatePage'
import { Join, Start } from './app/Onboarding'
import { OrgProvider, Staff, useOrg } from './app/session'
import { Shell } from './app/Shell'
import { Overview } from './views/Overview'
import { Permits } from './views/Permits'
import { Inspections } from './views/Inspections'
import { Incidents } from './views/Incidents'
import { Actions, Talks, Workforce } from './views/People'
import { Settings } from './views/Settings'

export function App() {
  return (
    <Routes>
      <Route path="/g/:token" element={<GatePage />} />
      <Route path="/join/:code" element={<Staff><Join /></Staff>} />
      <Route path="/*" element={<Staff><OrgProvider empty={reload => <Start onCreated={reload} />}><Staffed /></OrgProvider></Staff>} />
    </Routes>
  )
}

function Staffed() {
  const { snap, can } = useOrg()
  // Client signatories see permits only.
  if (snap.me.role === 'approver') {
    return (
      <Routes>
        <Route element={<Shell />}>
          <Route path="permits" element={<Permits />} />
          <Route path="*" element={<Navigate to="/permits" replace />} />
        </Route>
      </Routes>
    )
  }
  return (
    <Routes>
      <Route element={<Shell />}>
        <Route index element={<Overview />} />
        <Route path="permits" element={<Permits />} />
        <Route path="inspections" element={<Inspections />} />
        <Route path="incidents" element={<Incidents />} />
        <Route path="talks" element={<Talks />} />
        <Route path="workforce" element={<Workforce />} />
        <Route path="actions" element={<Actions />} />
        {can.manage && <Route path="settings" element={<Settings />} />}
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  )
}
