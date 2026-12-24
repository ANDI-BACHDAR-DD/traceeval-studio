import { logout } from "@/app/auth/actions";
import { SubmitButton } from "@/components/ui/submit-button";

export const SignOut = () => <form action={logout}><SubmitButton pendingText="Logging out" variant="outline" size="sm">Log out</SubmitButton></form>;
