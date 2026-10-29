const { run, one, q, tx } = require('./db');

// ---------- Helper functions ----------

// Retourne la liste des lits disponibles (disponible = true)
async function getAvailableBeds() {
  return q('SELECT l.* FROM lit l WHERE l.disponible = TRUE ORDER BY l.idLit');
}

// Affecte un lit à un patient et crée une hospitalisation
async function assignBed(idPatient, idLit, dateEntree = new Date().toISOString()) {
  // Vérifier que le patient existe
  const patient = await one('SELECT * FROM patient WHERE "idUtilisateur" = ?', idPatient);
  if (!patient) throw new Error('Patient introuvable');
  // Vérifier que le lit existe et est disponible
  const lit = await one('SELECT * FROM lit WHERE "idLit" = ?', idLit);
  if (!lit) throw new Error('Lit introuvable');
  if (!lit.disponible) throw new Error('Lit déjà occupé');

  // Créer l'hospitalisation et mettre le lit à indisponible dans une transaction
  return tx(async client => {
    const res = await client.query(
      `INSERT INTO hospitalisation ("idPatient", "idLit", dateEntree, statut)
       VALUES ($1, $2, $3, 'active') RETURNING "idHospitalisation" AS id`,
      [idPatient, idLit, dateEntree]
    );
    await client.query('UPDATE lit SET disponible = FALSE WHERE "idLit" = $1', [idLit]);
    return res.rows[0].id;
  });
}

// Décharger une hospitalisation (mise à jour du statut et libération du lit)
async function dischargeHospitalisation(idHospitalisation, dateSortie = new Date().toISOString()) {
  return tx(async client => {
    const hosp = await client.query('SELECT * FROM hospitalisation WHERE "idHospitalisation" = $1', [idHospitalisation]);
    if (hosp.rowCount === 0) throw new Error('Hospitalisation introuvable');
    const { idLit } = hosp.rows[0];
    await client.query(
      `UPDATE hospitalisation SET statut = 'terminee', "dateSortie" = $1 WHERE "idHospitalisation" = $2`,
      [dateSortie, idHospitalisation]
    );
    await client.query('UPDATE lit SET disponible = TRUE WHERE "idLit" = $1', [idLit]);
    return { ok: true };
  });
}

module.exports = {
  getAvailableBeds,
  assignBed,
  dischargeHospitalisation,
};
