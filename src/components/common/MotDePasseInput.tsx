import { useState } from "react";
import { EyeCloseIcon, EyeIcon } from "../../icons";

interface MotDePasseInputProps {
  value: string;
  onChange: (valeur: string) => void;
  className?: string;
  placeholder?: string;
  autoComplete?: string;
  required?: boolean;
  id?: string;
  name?: string;
  disabled?: boolean;
}

/** Champ mot de passe avec bouton œil pour afficher ou masquer la saisie. */
export default function MotDePasseInput({
  value,
  onChange,
  className = "",
  placeholder,
  autoComplete = "current-password",
  required = false,
  id,
  name,
  disabled = false,
}: MotDePasseInputProps) {
  const [visible, setVisible] = useState(false);

  return (
    <div className="relative">
      <input
        type={visible ? "text" : "password"}
        value={value}
        onChange={evenement => onChange(evenement.target.value)}
        className={className}
        style={{ paddingRight: "2.75rem" }}
        placeholder={placeholder}
        autoComplete={autoComplete}
        required={required}
        id={id}
        name={name}
        disabled={disabled}
      />
      <button
        type="button"
        onClick={() => setVisible(etat => !etat)}
        aria-label={visible ? "Masquer le mot de passe" : "Afficher le mot de passe"}
        title={visible ? "Masquer le mot de passe" : "Afficher le mot de passe"}
        className="absolute right-2 top-1/2 -translate-y-1/2 rounded-md p-1.5 text-gray-500 hover:bg-gray-100 hover:text-gray-700 dark:text-gray-400 dark:hover:bg-gray-800 dark:hover:text-gray-200"
      >
        {visible ? (
          <EyeIcon className="fill-gray-500 dark:fill-gray-400 size-5" aria-hidden="true" />
        ) : (
          <EyeCloseIcon className="fill-gray-500 dark:fill-gray-400 size-5" aria-hidden="true" />
        )}
      </button>
    </div>
  );
}
