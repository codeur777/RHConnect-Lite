-- RHConnect Lite — ajout du site au registre des pointages.
--
-- Le site est saisi sur le poste et recopié dans le journal Google Sheet
-- (colonne « Site ») ainsi que dans l'export serveur. Les pointages déjà
-- enregistrés conservent une valeur vide : aucune donnée n'est perdue.

ALTER TABLE pointages_sync ADD COLUMN site TEXT NOT NULL DEFAULT '';
