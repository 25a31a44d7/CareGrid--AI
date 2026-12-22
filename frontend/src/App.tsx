import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import { OperatorModal } from "./components/OperatorModal";
import { CareGridProvider } from "./context/CareGridContext";
import { AIAgentsPage } from "./pages/AIAgentsPage";
import { AdministrationPage } from "./pages/AdministrationPage";
import { AuditLogsPage } from "./pages/AuditLogsPage";
import { BedManagementPage } from "./pages/BedManagementPage";
import { CommandCenterPage } from "./pages/CommandCenterPage";
import { DischargeManagementPage } from "./pages/DischargeManagementPage";
import { EmergencySimulationPage } from "./pages/EmergencySimulationPage";
import { OperationalAlertsPage } from "./pages/OperationalAlertsPage";
import { PatientFlowPage } from "./pages/PatientFlowPage";
import { ShiftHandoverPage } from "./pages/ShiftHandoverPage";
import { StaffManagementPage } from "./pages/StaffManagementPage";

export default function App() {
  return (
    <CareGridProvider>
      <BrowserRouter>
        <Routes>
          <Route path="/" element={<CommandCenterPage />} />
          <Route path="/command-center" element={<Navigate to="/" replace />} />
          <Route path="/patient-flow" element={<PatientFlowPage />} />
          <Route path="/bed-management" element={<BedManagementPage />} />
          <Route path="/staff-management" element={<StaffManagementPage />} />
          <Route path="/ai-agents" element={<AIAgentsPage />} />
          <Route path="/discharge-management" element={<DischargeManagementPage />} />
          <Route path="/emergency-simulation" element={<EmergencySimulationPage />} />
          <Route path="/operational-alerts" element={<OperationalAlertsPage />} />
          <Route path="/shift-handover" element={<ShiftHandoverPage />} />
          <Route path="/audit-logs" element={<AuditLogsPage />} />
          <Route path="/administration" element={<AdministrationPage />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
        <OperatorModal />
      </BrowserRouter>
    </CareGridProvider>
  );
}
