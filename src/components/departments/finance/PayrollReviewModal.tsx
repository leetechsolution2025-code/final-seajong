import React, { useEffect, useState, useMemo } from "react";
import { fmtVnd as _fmtVnd } from "@/utils/formatters";
import { CheckCircleFill, XCircleFill, XLg, CashStack } from "react-bootstrap-icons";
import { Button } from "@/components/common/Button";
import { Badge } from "@/components/common/Badge";
import { FullWidthTable } from "@/components/common/FullWidthTable";
import { Offcanvas } from "@/components/common/Offcanvas";

interface PayrollReviewModalProps {
  isOpen: boolean;
  month: number;
  year: number;
  mode?: "accounting" | "director";
  approvalDocId?: string;
  onClose: () => void;
  onActionSuccess?: (decision: "approve" | "reject") => void;
}

const fmtVnd = (n: number | undefined | null) => _fmtVnd(n, "đ");

export function PayrollReviewModal({
  isOpen,
  month,
  year,
  mode = "accounting",
  approvalDocId,
  onClose,
  onActionSuccess,
}: PayrollReviewModalProps) {
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [data, setData] = useState<any>(null);
  const [error, setError] = useState("");
  const [rejectNote, setRejectNote] = useState("");
  const [showRejectBox, setShowRejectBox] = useState(false);
  const [selectedEmployee, setSelectedEmployee] = useState<any>(null);

  const loadPayroll = async () => {
    setLoading(true);
    setError("");
    try {
      const res = await fetch(`/api/hr/attendance-payroll?month=${month}&year=${year}`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = await res.json();
      setData(json);
    } catch (e: any) {
      setError(e?.message || "Không thể tải dữ liệu bảng lương");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (isOpen) {
      loadPayroll();
      setShowRejectBox(false);
      setRejectNote("");
      setSelectedEmployee(null);
    }
  }, [isOpen, month, year]);

  const employees = useMemo(() => {
    if (!data?.departments) return [];
    const stdDays = data?.stats?.workDays || 26;
    return data.departments.flatMap((dept: any) =>
      (dept.employees || []).map((emp: any) => {
        const cong = (emp.attendance || []).reduce((acc: number, a: any) => acc + (a?.workday || 0), 0);
        const phep = (emp.attendance || []).reduce((acc: number, a: any) => acc + (a?.leaveDays || 0), 0);
        const ot = (emp.attendance || []).reduce((acc: number, a: any) => acc + (a?.otHours || 0), 0);
        const salary = Math.trunc(emp.baseSalary || 0);
        const mealTotal = Math.trunc((emp.mealAllowance || 0) * cong);
        const fuelAllow = Math.trunc(emp.fuelAllowance || 0);
        const phoneAllow = Math.trunc(emp.phoneAllowance || 0);
        const seniorityAllow = Math.trunc(emp.seniorityAllowance || 0);
        const otherAllow = fuelAllow + phoneAllow + seniorityAllow;
        const allowances = mealTotal + otherAllow;
        const salaryTheoCong = Math.trunc((salary / stdDays) * cong);
        const otSalary = Math.trunc(ot * (salary / stdDays / 8));
        const insDed = Math.trunc(emp.insuranceDeduction ?? 0);
        const advDed = Math.trunc(emp.advanceDeduction ?? 0);
        const khauTru = insDed + advDed;
        const net = Math.max(0, Math.trunc((salary / stdDays) * cong + allowances + otSalary - khauTru));
        return {
          ...emp,
          deptName: dept.name,
          stdDays,
          cong,
          phep,
          ot,
          salary,
          salaryTheoCong,
          mealTotal,
          fuelAllow,
          phoneAllow,
          seniorityAllow,
          allowances,
          otSalary,
          insDed,
          advDed,
          khauTru,
          net,
        };
      })
    );
  }, [data]);

  const totals = useMemo(() => {
    return employees.reduce(
      (acc: any, e: any) => {
        acc.salary += e.salary;
        acc.allowances += e.allowances;
        acc.khauTru += e.khauTru;
        acc.otSalary += e.otSalary;
        acc.net += e.net;
        return acc;
      },
      { salary: 0, allowances: 0, khauTru: 0, otSalary: 0, net: 0 }
    );
  }, [employees]);

  const handleDecision = async (decision: "approve" | "reject") => {
    if (decision === "reject" && !showRejectBox) {
      setShowRejectBox(true);
      return;
    }
    setSubmitting(true);
    setError("");
    try {
      const token =
        typeof window !== "undefined"
          ? sessionStorage.getItem("seajong_token") || localStorage.getItem("seajong_token")
          : null;
      const mm = String(month).padStart(2, "0");
      const blCode = `BL-${year}-${mm}`;

      const res =
        mode === "director"
          ? await fetch(`/api/approval-documents/${encodeURIComponent(approvalDocId || blCode)}/status`, {
              method: "PATCH",
              headers: {
                "Content-Type": "application/json",
                ...(token ? { Authorization: `Bearer ${token}` } : {}),
              },
              body: JSON.stringify({
                status: decision === "approve" ? "approved" : "rejected",
                note: rejectNote.trim() || undefined,
                entityCode: blCode,
                entityType: "payroll",
              }),
            })
          : await fetch("/api/hr/payroll/accounting-decision", {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                ...(token ? { Authorization: `Bearer ${token}` } : {}),
              },
              body: JSON.stringify({
                month,
                year,
                decision,
                note: rejectNote.trim() || undefined,
              }),
            });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(json?.error || "Không thể xử lý phê duyệt bảng lương");
        return;
      }
      window.dispatchEvent(new CustomEvent("seajong_notifications_updated"));
      window.dispatchEvent(new CustomEvent("decodoor_notification_created"));
      onActionSuccess?.(decision);
      onClose();
    } catch {
      setError("Không thể kết nối máy chủ");
    } finally {
      setSubmitting(false);
    }
  };

  if (!isOpen) return null;

  const isAccountingPending = Boolean(data?.isAccountingPending);
  const isAccountingApproved = Boolean(data?.isAccountingApproved);
  const isAccountingRejected = Boolean(data?.isAccountingRejected);
  const isDirectorSubmitted = Boolean(data?.isDirectorSubmitted);
  const isDirectorApproved = Boolean(data?.isDirectorApproved);
  const canReview =
    !loading && (mode === "director" ? !isDirectorApproved : !isAccountingApproved);

  return (
    <div className="fixed inset-0 z-[5300] bg-slate-100 flex flex-col p-2 gap-2 overflow-hidden">
      {/* Header */}
      <div className="bg-white rounded-xl border border-slate-200 px-4 py-3 flex items-center justify-between gap-3 shrink-0 shadow-2xs">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-10 h-10 rounded-xl bg-sky-50 border border-sky-200 text-sky-600 flex items-center justify-center shrink-0">
            <CashStack size={20} />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h2 className="m-0 text-base font-bold text-slate-900">
                {mode === "director"
                  ? `Xem xét và phê duyệt bảng lương Tháng ${String(month).padStart(2, "0")}/${year}`
                  : `Kiểm tra và duyệt bảng lương Tháng ${String(month).padStart(2, "0")}/${year}`}
              </h2>
              {isDirectorApproved ? (
                <Badge variant="success">Giám đốc đã duyệt</Badge>
              ) : isDirectorSubmitted ? (
                <Badge variant="warning">Chờ Giám đốc duyệt</Badge>
              ) : isAccountingApproved ? (
                <Badge variant="success">Kế toán đã duyệt</Badge>
              ) : isAccountingRejected ? (
                <Badge variant="danger">Kế toán từ chối</Badge>
              ) : isAccountingPending ? (
                <Badge variant="warning">Chờ kế toán duyệt</Badge>
              ) : (
                <Badge variant="neutral">Bản nháp</Badge>
              )}
            </div>
            <p className="m-0 text-xs text-slate-500 mt-0.5">
              {employees.length} nhân sự • Tổng thực lĩnh:{" "}
              <strong className="text-emerald-700">{fmtVnd(totals.net)}</strong>
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {canReview && (
            <>
              <Button
                variant="danger"
                size="sm"
                leftIcon={<XCircleFill size={14} />}
                onClick={() => handleDecision("reject")}
                disabled={submitting}
              >
                {showRejectBox ? "Xác nhận Từ chối" : "Từ chối"}
              </Button>
              <Button
                variant="success"
                size="sm"
                leftIcon={<CheckCircleFill size={14} />}
                onClick={() => handleDecision("approve")}
                isLoading={submitting}
              >
                {mode === "director" ? "Phê duyệt" : "Duyệt bảng lương"}
              </Button>
            </>
          )}
          <button
            type="button"
            onClick={onClose}
            className="w-8 h-8 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-500 flex items-center justify-center cursor-pointer"
            title="Đóng"
          >
            <XLg size={14} />
          </button>
        </div>
      </div>

      {showRejectBox && (
        <div className="bg-rose-50 border border-rose-200 rounded-xl px-4 py-2.5 flex items-center gap-3 shrink-0">
          <input
            type="text"
            value={rejectNote}
            onChange={(e) => setRejectNote(e.target.value)}
            placeholder="Nhập lý do từ chối bảng lương để gửi lại Nhân sự..."
            className="flex-1 px-3 py-1.5 rounded-lg border border-rose-300 bg-white text-sm outline-none focus:border-rose-500"
          />
          <Button variant="outline" size="sm" onClick={() => setShowRejectBox(false)}>
            Hủy
          </Button>
        </div>
      )}

      {error && (
        <div className="bg-rose-50 border border-rose-200 text-rose-700 rounded-xl px-4 py-2 text-xs font-semibold shrink-0">
          {error}
        </div>
      )}

      {/* Bảng chi tiết lương */}
      <div className="flex-1 bg-white rounded-xl border border-slate-200 shadow-2xs overflow-hidden flex flex-col min-h-0">
        {loading ? (
          <div className="flex-1 flex items-center justify-center text-sm text-slate-500">
            Đang tải dữ liệu bảng lương...
          </div>
        ) : (
          <FullWidthTable className="flex-1">
            <table className="w-full text-left border-collapse text-xs">
              <thead className="sticky top-0 z-10 bg-slate-50 border-b border-slate-200 text-slate-600 uppercase text-[11px] font-bold">
                <tr>
                  <th className="py-2.5 px-3 text-center w-12">STT</th>
                  <th className="py-2.5 px-3">Nhân viên</th>
                  <th className="py-2.5 px-3 text-right">Lương cơ bản</th>
                  <th className="py-2.5 px-3 text-center">Ngày công</th>
                  <th className="py-2.5 px-3 text-right">Phụ cấp</th>
                  <th className="py-2.5 px-3 text-right">Khấu trừ</th>
                  <th className="py-2.5 px-3 text-right">Lương OT</th>
                  <th className="py-2.5 px-3 text-right">Thực lĩnh</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {employees.map((emp: any, idx: number) => (
                  <tr
                    key={emp.id}
                    onClick={() => setSelectedEmployee(emp)}
                    className="hover:bg-sky-50/70 cursor-pointer transition-colors"
                  >
                    <td className="py-2.5 px-3 text-center text-slate-400 font-semibold">{idx + 1}</td>
                    <td className="py-2.5 px-3">
                      <div className="font-semibold text-slate-800">{emp.fullName}</div>
                      <div className="text-[11px] text-slate-400">
                        {emp.positionTitle || "Nhân viên"} • {emp.deptName}
                      </div>
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono text-slate-700">{fmtVnd(emp.salary)}</td>
                    <td className="py-2.5 px-3 text-center font-mono font-bold text-sky-700">
                      {Number(emp.cong || 0).toFixed(1)}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono text-slate-700">{fmtVnd(emp.allowances)}</td>
                    <td className="py-2.5 px-3 text-right font-mono text-rose-600">{fmtVnd(emp.khauTru)}</td>
                    <td className="py-2.5 px-3 text-right font-mono text-slate-700">{fmtVnd(emp.otSalary)}</td>
                    <td className="py-2.5 px-3 text-right font-mono font-bold text-emerald-700">
                      {fmtVnd(emp.net)}
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot className="sticky bottom-0 bg-slate-50 border-t-2 border-slate-200 font-bold text-slate-800">
                <tr>
                  <td colSpan={2} className="py-2.5 px-3 text-right uppercase text-[11px]">
                    Tổng cộng ({employees.length} nhân sự)
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono">{fmtVnd(totals.salary)}</td>
                  <td />
                  <td className="py-2.5 px-3 text-right font-mono">{fmtVnd(totals.allowances)}</td>
                  <td className="py-2.5 px-3 text-right font-mono text-rose-600">{fmtVnd(totals.khauTru)}</td>
                  <td className="py-2.5 px-3 text-right font-mono">{fmtVnd(totals.otSalary)}</td>
                  <td className="py-2.5 px-3 text-right font-mono text-emerald-700">{fmtVnd(totals.net)}</td>
                </tr>
              </tfoot>
            </table>
          </FullWidthTable>
        )}
      </div>

      {/* Offcanvas Chi tiết phiếu lương nhân viên (400px chuẩn dự án) */}
      <Offcanvas
        isOpen={!!selectedEmployee}
        onClose={() => setSelectedEmployee(null)}
        width="400px"
        zIndex={5400}
        title="Chi tiết phiếu lương"
        description={
          selectedEmployee
            ? `${selectedEmployee.fullName} • Tháng ${String(month).padStart(2, "0")}/${year}`
            : ""
        }
        icon={<CashStack size={18} />}
        footer={
          <div className="flex justify-end w-full">
            <Button variant="outline" size="sm" onClick={() => setSelectedEmployee(null)}>
              Đóng
            </Button>
          </div>
        }
      >
        {selectedEmployee && (
          <div className="flex flex-col gap-3.5 text-xs">
            <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3 space-y-1.5">
              <div className="flex justify-between">
                <span className="text-slate-500">Họ tên</span>
                <span className="font-bold text-slate-800">{selectedEmployee.fullName}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Chức vụ / Phòng ban</span>
                <span className="font-medium text-slate-700 text-right">
                  {selectedEmployee.positionTitle || "Nhân viên"} • {selectedEmployee.deptName}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Ngày công / Chuẩn</span>
                <span className="font-mono font-bold text-sky-700">
                  {Number(selectedEmployee.cong || 0).toFixed(1)} / {selectedEmployee.stdDays} ngày
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Nghỉ phép / Giờ OT</span>
                <span className="font-mono text-slate-700">
                  {Number(selectedEmployee.phep || 0).toFixed(1)} ngày •{" "}
                  {Number(selectedEmployee.ot || 0).toFixed(1)} giờ
                </span>
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 bg-white p-3 space-y-2">
              <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500 pb-1 border-b border-slate-100">
                Thu nhập
              </div>
              <div className="flex justify-between">
                <span className="text-slate-600">Lương cơ bản</span>
                <span className="font-mono font-semibold text-slate-800">
                  {fmtVnd(selectedEmployee.salary)}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-600">Lương theo ngày công</span>
                <span className="font-mono font-semibold text-slate-800">
                  {fmtVnd(selectedEmployee.salaryTheoCong)}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-600">Phụ cấp ăn trưa</span>
                <span className="font-mono text-slate-700">{fmtVnd(selectedEmployee.mealTotal)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-600">Phụ cấp xăng xe / ĐT / Thâm niên</span>
                <span className="font-mono text-slate-700">
                  {fmtVnd(
                    selectedEmployee.fuelAllow +
                      selectedEmployee.phoneAllow +
                      selectedEmployee.seniorityAllow
                  )}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-600">Lương làm thêm (OT)</span>
                <span className="font-mono text-slate-700">{fmtVnd(selectedEmployee.otSalary)}</span>
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 bg-white p-3 space-y-2">
              <div className="text-[11px] font-bold uppercase tracking-wider text-rose-600 pb-1 border-b border-slate-100">
                Khấu trừ
              </div>
              <div className="flex justify-between">
                <span className="text-slate-600">Bảo hiểm (BHXH, BHYT, BHTN)</span>
                <span className="font-mono text-rose-600">-{fmtVnd(selectedEmployee.insDed)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-600">Tạm ứng / Khấu trừ khác</span>
                <span className="font-mono text-rose-600">-{fmtVnd(selectedEmployee.advDed)}</span>
              </div>
            </div>

            <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 flex items-center justify-between">
              <span className="text-xs font-bold uppercase text-emerald-900">Thực lĩnh</span>
              <span className="text-base font-extrabold font-mono text-emerald-700">
                {fmtVnd(selectedEmployee.net)}
              </span>
            </div>
          </div>
        )}
      </Offcanvas>
    </div>
  );
}
