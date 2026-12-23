import { isLocalSession, storedUserId } from "./auth-session";
import type { CompanyInfo, Membership } from "./data";
import { storedCompanyId } from "./scope";

/**
 * **مالك الجهاز** (٢٣ ديسمبر ٢٠٢٦).
 *
 * في الوضع المحلي مفيش `company_members` على أي سيرفر: القراءة كانت بترجع فاضية، فـ`teamQuery`
 * ترجّع `me: null`. ونتيجةً لذلك:
 *
 * - شاشة «الصلاحيات» كانت بترجع `null` من أول سطر (`if (!me) return null`)، فيشوف صاحب المحل
 *   العنوان وزر «حفظ الإعدادات» وبس — بلا صف واحد (٢٧٣).
 * - `isOwner` بيبقى false دايمًا، فكل حاجة محتاجة المالك (الفريق · الفروع · أكواد الانضمام) تختفي.
 *
 * الحساب اللي بيعمل «ابدأ على الجهاز ده» هو **مالك شركته المحلية**، وكل جهاز محلي شركة لوحده.
 * الحكم من بادئة المعرّف (`local-…`) مش من علامة في التخزين، فالبيانات اللي على الأجهزة دلوقتي
 * بقت ملك صاحبها من غير أي ترحيل ومن غير ما يتغيّر فيها حاجة.
 */
export const LOCAL_OWNER_ROLE = "owner";

export function localOwnerTeam(): { me: Membership; members: Membership[]; company: CompanyInfo | null } | null {
  const uid = storedUserId();
  if (!uid || !isLocalSession(uid)) return null;
  const companyId = storedCompanyId(uid) ?? `local-company-${uid.replace(/^local-/, "")}`;
  const me: Membership = {
    company_id: companyId,
    user_id: uid,
    role: LOCAL_OWNER_ROLE,
    rep_code: null,
    display_name: null,
    branch_id: null,
  };
  const company: CompanyInfo = {
    id: companyId,
    name: "",
    join_rep: null,
    join_manager: null,
    // صاحب الحساب بيشوف عدّاد الأجهزة؛ في الجهاز المحلي ده بيته.
    show_install_stats: true,
  };
  return { me, members: [me], company };
}
